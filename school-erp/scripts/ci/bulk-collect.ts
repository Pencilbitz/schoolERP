/**
 * G-collect — the bulk fee collection spreadsheet, out and back in.
 *
 * A file that takes money is a different kind of file from one that maps
 * teachers to subjects: the mistakes are irreversible and they are made by
 * somebody typing into Excel at speed. So the properties asserted here are all
 * about what the reader REFUSES, and the first one is the one the whole design
 * rests on:
 *
 *   1. A downloaded template, uploaded untouched, collects nothing. If a blank
 *      Paid column ever read as "collect the whole due", the first school to
 *      round-trip a file would bill a class in full.
 *   2. Nothing may be collected that is not owed — not per head, not in total,
 *      and not as a late fee.
 *   3. One child, one row. A duplicated row is a duplicated receipt.
 *   4. The counter's rules are the file's rules, in the counter's own words:
 *      the mode list, `require_reference`, `require_bank`, `validate_reference`
 *      and "no payment in the future" all refuse a row here exactly as they
 *      refuse a payment at the window.
 *
 * Run:
 *   node --experimental-strip-types --import ./scripts/ci/alias-register.mjs \
 *     scripts/ci/bulk-collect.ts
 */
import { toCsv } from '../../src/lib/csv.ts';
import {
  collectionHeaders,
  collectionRows,
  headerBands,
  readAmount,
  readCollectionFile,
  readCollectionGrid,
  readDate,
  readMode,
  type BulkCollectWorkspace,
} from '../../src/features/fees/bulk-collect-csv.ts';
import { DEFAULT_COLLECTION_RULES } from '../../src/features/fees/collection-rules.ts';

let failed = 0;
function eq(what: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(
    `  ${ok ? '✓' : '✗'} ${what}` +
      (ok ? '' : `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`),
  );
}

function has(what: string, got: string | null | undefined, fragment: string) {
  const ok = typeof got === 'string' && got.includes(fragment);
  if (!ok) failed += 1;
  console.log(
    `  ${ok ? '✓' : '✗'} ${what}` +
      (ok ? '' : `\n      got  ${JSON.stringify(got)}\n      want …${fragment}…`),
  );
}

/* -------------------------------------------------------------------------- */
/* One class, four children, three heads                                      */
/* -------------------------------------------------------------------------- */

const TUITION = 'aaaaaaaa-0000-4000-8000-000000000001';
const TRANSPORT = 'aaaaaaaa-0000-4000-8000-000000000002';
const EXAM = 'aaaaaaaa-0000-4000-8000-000000000003';

const ARJUN = 'bbbbbbbb-0000-4000-8000-000000000001';
const MEERA = 'bbbbbbbb-0000-4000-8000-000000000002';
const KABIR = 'bbbbbbbb-0000-4000-8000-000000000003';
const NOTHING_DUE = 'bbbbbbbb-0000-4000-8000-000000000004';

const HDFC = 'cccccccc-0000-4000-8000-000000000001';

const TODAY = '2026-09-02';

const school: BulkCollectWorkspace = {
  scope: { id: 'dddddddd-0000-4000-8000-000000000001', name: 'Class II', wholeSchool: false },
  heads: [
    { id: TUITION, name: 'Tuition Fee', column: 'Tuition Fee' },
    { id: TRANSPORT, name: 'Transport Fee', column: 'Transport Fee' },
    { id: EXAM, name: 'Exam Fee', column: 'Exam Fee' },
  ],
  students: [
    {
      id: ARJUN,
      name: 'Arjun Nair',
      admissionNo: '2024/117',
      className: 'Class II',
      billed: { [TUITION]: 12000, [TRANSPORT]: 900, [EXAM]: 600 },
      due: { [TUITION]: 4200, [TRANSPORT]: 900, [EXAM]: 0 },
      lateFee: 150,
      unpriced: false,
    },
    {
      id: MEERA,
      name: 'Meera Iyer',
      admissionNo: 'ADM0042',
      className: 'Class II',
      billed: { [TUITION]: 12000, [TRANSPORT]: 900, [EXAM]: 600 },
      due: { [TUITION]: 4200, [TRANSPORT]: 0, [EXAM]: 600 },
      lateFee: 0,
      unpriced: false,
    },
    {
      id: KABIR,
      name: 'Kabir Shah',
      admissionNo: 'ADM0043',
      className: 'Class II',
      billed: { [TUITION]: 12000 },
      due: { [TUITION]: 1000 },
      lateFee: 0,
      unpriced: false,
    },
    {
      id: NOTHING_DUE,
      name: 'Sana Qureshi',
      admissionNo: 'ADM0044',
      className: 'Class II',
      billed: {},
      due: {},
      lateFee: 0,
      unpriced: true,
    },
  ],
  accounts: [{ id: HDFC, name: 'HDFC — Fee Account' }],
  rules: { ...DEFAULT_COLLECTION_RULES },
  validateReference: false,
  today: TODAY,
  locked: null,
  canCollect: true,
};

const HEADERS = collectionHeaders(school.heads);

/** A file with the fixed columns and the three head pairs, filled in by hand. */
function sheet(...rows: (string | number)[][]): string {
  return toCsv(HEADERS, rows);
}

/**
 * One row of the template, so a test can change one cell without restating
 * sixteen. Column order is `collectionHeaders`': the three leading columns,
 * then Billed/Pending/Paid per head, then the eight trailing ones.
 */
function row(
  admissionNo: string,
  paid: { tuition?: string | number; transport?: string | number; exam?: string | number } = {},
  trailing: {
    lateFee?: string | number;
    mode?: string;
    date?: string;
    reference?: string;
    bank?: string;
    remark?: string;
  } = {},
): (string | number)[] {
  const student = school.students.find((entry) => entry.admissionNo === admissionNo);
  const billedOf = (id: string) => student?.billed[id] ?? 0;
  const dueOf = (id: string) => student?.due[id] ?? 0;

  return [
    admissionNo,
    student?.name ?? '',
    'Class II',
    billedOf(TUITION),
    dueOf(TUITION),
    paid.tuition ?? '',
    billedOf(TRANSPORT),
    dueOf(TRANSPORT),
    paid.transport ?? '',
    billedOf(EXAM),
    dueOf(EXAM),
    paid.exam ?? '',
    student?.lateFee ?? 0,
    trailing.lateFee ?? '',
    0,
    trailing.mode ?? '',
    trailing.date ?? '',
    trailing.reference ?? '',
    trailing.bank ?? '',
    trailing.remark ?? '',
  ];
}

/* -------------------------------------------------------------------------- */
console.log('\nThe round trip — the property everything else depends on');
/* -------------------------------------------------------------------------- */

const untouched = readCollectionFile(
  toCsv(HEADERS, collectionRows(school)),
  school,
);

/*
  Derived, not counted by hand.

  This was `3 + 3 * 3 + 8` — three identity columns, three per head, eight
  trailing — and it went stale the moment split tender (0317) added a second
  mode, amount and reference to the sheet. The arithmetic was wrong and the
  CODE was right, which is the failure mode a hardcoded count always has: it
  reports the guard's age, not a defect.

  Asking `collectionHeaders([])` for the fixed columns means the only claim left
  is the one worth making — three columns per head, and nothing else changes
  with the number of heads.
*/
const FIXED_COLUMNS = collectionHeaders([]).length;
eq(
  'the template names Billed, Pending and Paid per head',
  HEADERS.length,
  FIXED_COLUMNS + 3 * school.heads.length,
);
eq(
  'Billed and Pending sit in front of the blank the school types into',
  HEADERS.slice(3, 6),
  ['Tuition Fee Billed', 'Tuition Fee Pending', 'Tuition Fee Paid'],
);
eq('a template uploaded untouched collects nothing', untouched.ready, 0);
eq('and refuses nothing either — every row is simply skipped', untouched.errors, 0);
eq('every child on the roll is in the file', untouched.skipped, 4);
eq('so the total to be receipted is zero', untouched.total, 0);

/* -------------------------------------------------------------------------- */
console.log('\nWhat a filled-in row settles');
/* -------------------------------------------------------------------------- */

const plain = readCollectionFile(sheet(row('2024/117', { tuition: 4200 })), school);

eq('a row with one amount is ready', plain.ready, 1);
eq('and settles that head only', plain.rows[0].payload?.heads, [
  { fee_type_id: TUITION, amount: 4200 },
]);
eq('the receipt is written for what was typed', plain.rows[0].total, 4200);
eq('the default mode fills a blank Mode cell', plain.rows[0].payload?.payment_mode, 'cash');
eq('the default date fills a blank Date cell', plain.rows[0].payload?.paid_on, TODAY);

const several = readCollectionFile(
  sheet(row('2024/117', { tuition: 4200, transport: 900 }, { lateFee: 150 })),
  school,
);
eq('several heads and a penalty add up to one receipt', several.rows[0].total, 5250);
eq('the penalty is carried apart from the fee', several.rows[0].payload?.fine_amount, 150);
eq('and the heads keep their own figures', several.rows[0].payload?.heads, [
  { fee_type_id: TUITION, amount: 4200 },
  { fee_type_id: TRANSPORT, amount: 900 },
]);

const partial = readCollectionFile(sheet(row('2024/117', { tuition: 2000 })), school);
eq('a part payment is allowed', partial.rows[0].payload?.heads, [
  { fee_type_id: TUITION, amount: 2000 },
]);

const typed = readCollectionFile(
  sheet(row('2024/117', { tuition: '₹ 4,200.00' })),
  school,
);
eq('rupee signs and thousands separators are read as money', typed.rows[0].total, 4200);

const dashes = readCollectionFile(
  sheet(row('2024/117', { tuition: '-', transport: 'nil' })),
  school,
);
eq('a dash or "nil" means nothing collected, not a bad number', dashes.skipped, 1);

/* -------------------------------------------------------------------------- */
console.log('\nNothing may be collected that is not owed');
/* -------------------------------------------------------------------------- */

const over = readCollectionFile(sheet(row('2024/117', { tuition: 6000 })), school);
eq('more than a head has open is refused', over.errors, 1);
has('and both figures are quoted', over.rows[0].message, 'only ₹4,200 is due');

const notCharged = readCollectionFile(sheet(row('2024/117', { exam: 500 })), school);
has(
  'a head the child is not charged on is refused',
  notCharged.rows[0].message,
  'Nothing is due on Exam Fee',
);

const negative = readCollectionFile(sheet(row('2024/117', { tuition: -100 })), school);
has(
  'a negative amount is refused rather than reversed',
  negative.rows[0].message,
  'reverse a receipt instead',
);

const gibberish = readCollectionFile(
  sheet(row('2024/117', { tuition: 'paid' })),
  school,
);
has('a cell that is not a number names its column', gibberish.rows[0].message, 'Tuition Fee Paid');

const bigFine = readCollectionFile(
  sheet(row('2024/117', {}, { lateFee: 500 })),
  school,
);
has('more late fee than has accrued is refused', bigFine.rows[0].message, 'only ₹150 has accrued');

const noFine = readCollectionFile(
  sheet(row('ADM0042', { tuition: 100 }, { lateFee: 50 })),
  school,
);
has('a penalty on a child with none is refused', noFine.rows[0].message, 'only ₹0 has accrued');

/* -------------------------------------------------------------------------- */
console.log('\nWho is paying');
/* -------------------------------------------------------------------------- */

const stranger = readCollectionFile(sheet(row('ADM9999', { tuition: 100 })), school);
has(
  'an admission number not on this roll is refused by name',
  stranger.rows[0].message,
  'ADM9999',
);

const blankAdmission = readCollectionFile(
  sheet(['', 'Somebody', 'Class II', 4200, 100, 0, '', 0, '', 0, '', '', '', '', '', '']),
  school,
);
has('a row with no admission number is refused', blankAdmission.rows[0].message, 'no admission number');

const twice = readCollectionFile(
  sheet(row('2024/117', { tuition: 1000 }), row('2024/117', { tuition: 500 })),
  school,
);
eq('the first of two rows for one child is ready', twice.rows[0].status, 'ready');
has('and the second is refused, naming the first', twice.rows[1].message, 'already on row 2');
eq('so one child can never be receipted twice by one file', twice.ready, 1);

/* -------------------------------------------------------------------------- */
console.log('\nThe counter’s rules are the file’s rules');
/* -------------------------------------------------------------------------- */

const future = readCollectionFile(
  sheet(row('2024/117', { tuition: 100 }, { date: '2026-12-25' })),
  school,
);
has('a payment dated in the future is refused', future.rows[0].message, 'cannot be dated in the future');

const backdated = readCollectionFile(
  sheet(row('2024/117', { tuition: 100 }, { date: '30/08/2026' })),
  school,
);
eq('a back-dated payment in Indian format is read', backdated.rows[0].payload?.paid_on, '2026-08-30');

const badDate = readCollectionFile(
  sheet(row('2024/117', { tuition: 100 }, { date: '31/02/2026' })),
  school,
);
has('a date that does not exist is refused', badDate.rows[0].message, 'not a date');

const cashRef = readCollectionFile(
  sheet(row('2024/117', { tuition: 100 }, { mode: 'Cash', reference: '004417' })),
  school,
);
has(
  'a reference typed against cash is caught, not silently dropped',
  cashRef.rows[0].message,
  'has no reference number',
);

const unknownMode = readCollectionFile(
  sheet(row('2024/117', { tuition: 100 }, { mode: 'barter' })),
  school,
);
has('a mode nobody recognises is refused', unknownMode.rows[0].message, 'not a payment mode');

const cashOnly: BulkCollectWorkspace = {
  ...school,
  rules: { ...school.rules, modes: ['cash'] },
};
const refusedMode = readCollectionFile(
  sheet(row('2024/117', { tuition: 100 }, { mode: 'Cheque' })),
  cashOnly,
);
has(
  'a mode this school switched off is refused in the settings’ own words',
  refusedMode.rows[0].message,
  'Settings → Fee Collection',
);

const strict: BulkCollectWorkspace = {
  ...school,
  rules: { ...school.rules, require_reference: true, require_bank: true },
};
const noReference = readCollectionFile(
  sheet(row('2024/117', { tuition: 100 }, { mode: 'Cheque', bank: 'HDFC — Fee Account' })),
  strict,
);
has(
  'require_reference asks for the instrument by its own name',
  noReference.rows[0].message,
  'Cheque number is required',
);

const noBank = readCollectionFile(
  sheet(row('2024/117', { tuition: 100 }, { mode: 'Cheque', reference: '004417' })),
  strict,
);
has('require_bank asks which account it went into', noBank.rows[0].message, 'which bank account');

const withBank = readCollectionFile(
  sheet(
    row('2024/117', { tuition: 100 }, {
      mode: 'Cheque',
      reference: '004417',
      bank: 'HDFC — Fee Account',
    }),
  ),
  strict,
);
eq('a named account is matched to its id', withBank.rows[0].payload?.bank_account_id, HDFC);

const wrongBank = readCollectionFile(
  sheet(row('2024/117', { tuition: 100 }, { mode: 'Cheque', reference: '1', bank: 'Axis' })),
  strict,
);
has('an account this school does not have is refused', wrongBank.rows[0].message, 'No bank account called');

const checked: BulkCollectWorkspace = { ...school, validateReference: true };
const sameCheque = readCollectionFile(
  sheet(
    row('2024/117', { tuition: 100 }, { mode: 'Cheque', reference: '004417' }),
    row('ADM0042', { tuition: 100 }, { mode: 'Cheque', reference: '004417' }),
  ),
  checked,
);
has(
  'the same reference twice inside one file is caught',
  sameCheque.rows[1].message,
  'already on row 2',
);

const otherNoRemark = readCollectionFile(
  sheet(row('2024/117', { tuition: 100 }, { mode: 'Other' })),
  school,
);
has(
  '"Other" with no remark says nothing about where the money came from',
  otherNoRemark.rows[0].message,
  'Say how this payment arrived',
);

/* -------------------------------------------------------------------------- */
console.log('\nFiles that have been through Excel and a clerk');
/* -------------------------------------------------------------------------- */

const aliased = readCollectionFile(
  [
    'Adm No,Name,Tuition Fee Paid,Mode,Date',
    '2024/117,Arjun Nair,4200,Cash,02/09/2026',
  ].join('\n'),
  school,
);
eq('the columns are matched by the names schools use', aliased.ready, 1);
eq('and the Due columns are not required to be there', aliased.rows[0].total, 4200);

const bare = readCollectionFile(
  ['Admission No,Tuition Fee', '2024/117,4200'].join('\n'),
  school,
);
eq('a head column with the "Paid" suffix deleted still reads', bare.ready, 1);

const noKey = readCollectionFile(['Name,Tuition Fee Paid', 'Arjun,4200'].join('\n'), school);
has('a file with no admission column is unusable and says why', noKey.fatal, 'Admission No column');

const noHeads = readCollectionFile(
  ['Admission No,Student Name', '2024/117,Arjun Nair'].join('\n'),
  school,
);
has('a file with no head columns is unusable and names them', noHeads.fatal, 'Tuition Fee Paid');

const extra = readCollectionFile(
  ['Admission No,Tuition Fee Paid,Phone', '2024/117,4200,9876543210'].join('\n'),
  school,
);
eq('a column nobody asked for is ignored, not fatal', extra.ready, 1);
eq('and it is named so nobody thinks it was read', extra.ignored, ['Phone']);

/**
 * The writer defuses a cell starting `-` so Excel does not treat it as a
 * formula; the reader has to undo exactly that, or the template this screen
 * writes cannot be read back by the screen that wrote it.
 */
const defused = readCollectionFile(
  toCsv(['Admission No', 'Tuition Fee Paid'], [["-117", 4200]]),
  {
    ...school,
    students: [{ ...school.students[0], admissionNo: '-117' }],
  },
);
eq('an admission number the writer defused is matched again', defused.ready, 1);

const quoted = readCollectionFile(
  ['Admission No,Tuition Fee Paid,Remark', '"2024/117","4,200","Camp, Saturday"'].join('\n'),
  school,
);
eq('a quoted cell containing a comma stays one cell', quoted.rows[0].payload?.remark, 'Camp, Saturday');

/* -------------------------------------------------------------------------- */
console.log('\nOne sheet across the whole school');
/* -------------------------------------------------------------------------- */

const wholeSchool: BulkCollectWorkspace = {
  ...school,
  scope: { id: 'all', name: 'this school', wholeSchool: true },
  students: [
    { ...school.students[0], className: 'Class II' },
    { ...school.students[1], className: 'Class III' },
  ],
};

const mixed = readCollectionFile(
  [
    'Admission No,Class,Tuition Fee Paid,Payment Mode,Payment Date',
    '2024/117,Class II,1000,Cash,2026-09-02',
    'ADM0042,Class III,2000,Cheque,01/09/2026',
  ].join('\n'),
  wholeSchool,
);
eq('two classes in one file are both ready', mixed.ready, 2);
eq('and each row keeps its own mode', mixed.rows.map((r) => r.payload?.payment_mode), [
  'cash',
  'cheque',
]);
eq('and its own date', mixed.rows.map((r) => r.payload?.paid_on), ['2026-09-02', '2026-09-01']);

const strangerHere = readCollectionFile(
  ['Admission No,Tuition Fee Paid', 'ADM9999,100'].join('\n'),
  wholeSchool,
);
has('a refusal names the scope it searched', strangerHere.rows[0].message, 'in this school');

/* -------------------------------------------------------------------------- */
console.log('\nWhat the sheet shows the person filling it in');
/* -------------------------------------------------------------------------- */

const template = collectionRows(school);
eq('Billed is what was charged on the head', template[0][3], 12000);
eq('Pending is what is still open on it', template[0][4], 4200);
eq('and the Paid cell beside them is blank', template[0][5], '');
eq(
  'Total Pending adds every head and the late fee',
  template[0][HEADERS.indexOf('Total Pending')],
  4200 + 900 + 0 + 150,
);
eq(
  'the mode column arrives filled in, per row',
  template[0][HEADERS.indexOf('Payment Mode')],
  'Cash',
);
eq('as does the date', template[0][HEADERS.indexOf('Payment Date')], TODAY);

/* -------------------------------------------------------------------------- */
console.log('\nThe workbook the school actually opens');
/* -------------------------------------------------------------------------- */

const bands = headerBands(school.heads);

eq('the identity columns are never typed into', bands[0].entryColumns, []);
eq('each head owns three columns', [bands[1].from, bands[1].to], [3, 5]);
eq('and exactly one of them is the blank', bands[1].entryColumns, [5]);
/*
  Also derived. The payment band is every trailing column the school types
  into, and split tender (0317) added to it; a literal here counts how many
  there were on the day it was written.
*/
eq(
  'every payment column is a column the school fills in',
  bands[bands.length - 1].entryColumns.length,
  bands[bands.length - 1].to - bands[bands.length - 1].from + 1,
);
eq(
  'the bands cover every column and no more',
  bands[bands.length - 1].to,
  HEADERS.length - 1,
);

/**
 * The workbook writes a merged band of group names ABOVE the column labels, so
 * the header is row 2 and the data starts on row 3. The reader has to find it —
 * a file whose header is not the first row is the ordinary case now, not the
 * exception.
 */
const withBand = readCollectionGrid(
  [
    ['Student', 'Student', 'Student', 'Tuition Fee', 'Tuition Fee', 'Tuition Fee'],
    ['Admission No', 'Student Name', 'Class', 'Tuition Fee Billed', 'Tuition Fee Pending', 'Tuition Fee Paid'],
    ['2024/117', 'Arjun Nair', 'Class II', '12000', '4200', '4200'],
  ],
  school,
);
eq('the header is found under the band row', withBand.ready, 1);
eq('and the band row is not read as a student', withBand.rows.length, 1);
eq(
  'a row is numbered as Excel numbers it, band included',
  withBand.rows[0].line,
  3,
);

const withTitle = readCollectionGrid(
  [
    ['Greenwood International School — fee collection'],
    [],
    ['Admission No', 'Tuition Fee Paid'],
    ['2024/117', '1000'],
  ],
  school,
);
eq('a title typed above the header does not break the file', withTitle.ready, 1);

const noHeaderAnywhere = readCollectionGrid(
  [['Name', 'Amount'], ['Arjun', '100']],
  school,
);
has(
  'a grid with no admission column is unusable and says why',
  noHeaderAnywhere.fatal,
  'Admission No column',
);

/* -------------------------------------------------------------------------- */
console.log('\nThe cell readers, on their own');
/* -------------------------------------------------------------------------- */

eq('a blank amount is zero', readAmount(''), 0);
eq('"0" is zero and not an error', readAmount('0'), 0);
eq('rubbish is not an amount', readAmount('abc'), null);
eq('paise survive', readAmount('1234.56'), 1234.56);
eq('ISO dates pass straight through', readDate('2026-09-02'), '2026-09-02');
eq('dd-mm-yyyy is read the way India writes it', readDate('02-09-2026'), '2026-09-02');
eq('a month that does not exist is refused', readDate('02/13/2026'), null);
eq('UPI is the QR mode', readMode('UPI'), 'qr');
eq('NEFT is an online transfer', readMode('neft'), 'online');
eq('the label the app itself prints is accepted', readMode('Demand draft'), 'dd');
eq('anything else is not a mode', readMode('barter'), null);

console.log(
  failed === 0
    ? '\nG-collect: PASS — a file cannot take money the school is not owed.\n'
    : `\nG-collect: FAIL — ${failed} rule(s) broken.\n`,
);
process.exit(failed === 0 ? 0 : 1);
