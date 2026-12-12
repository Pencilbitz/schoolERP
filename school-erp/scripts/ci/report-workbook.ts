/**
 * G-XL — what an exported report looks like when it lands in Excel.
 *
 * Every report module ends at the same button, and the failure it protects
 * against is not a crash. A workbook whose amounts are text opens perfectly and
 * cannot be summed; one whose dates are text sorts 1 April before 1 March; one
 * whose columns are all 18 characters wide shows `######` for the money and
 * three inches of white space for the class. Nobody files a bug for any of
 * that — they retype the file, and keep retyping it.
 *
 * So the round trip is proven against the real writer: build a sheet, read the
 * bytes back with the same library Excel-compatible tools use, and assert on
 * the cells.
 *
 *   node --experimental-strip-types --import ./scripts/ci/alias-register.mjs \
 *        scripts/ci/report-workbook.ts
 */
import ExcelJS from 'exceljs';

import { buildReportWorkbook } from '../../src/lib/report-workbook.ts';

let failed = 0;
function eq(what: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(
    `  ${ok ? '✓' : '✗'} ${what}${ok ? '' : `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`,
  );
}
function ok(what: string, condition: boolean, detail = '') {
  if (!condition) failed += 1;
  console.log(`  ${condition ? '✓' : '✗'} ${what}${condition ? '' : `\n      ${detail}`}`);
}

console.log('G-XL — the Excel export\n');

const columns = [
  { key: 'receipt_no', label: 'Receipt no' },
  { key: 'taken_at', label: 'Date', format: 'date' as const },
  { key: 'applicant', label: 'Applicant' },
  { key: 'amount', label: 'Amount', format: 'currency' as const, total: true },
  { key: 'seats', label: 'Seats', format: 'number' as const, total: true },
  { key: 'share', label: 'Share', format: 'percent' as const },
];

const rows = [
  {
    receipt_no: 'ADM/2026/0001',
    // 02:00 IST on the 3rd — 20:30 UTC on the 2nd. The day this lands on is
    // the whole reason `SCHOOL_OFFSET_MS` is in the writer.
    taken_at: '2026-08-02T20:30:00.000Z',
    applicant: 'Ravi Sharma',
    amount: 1250.5,
    seats: 40,
    share: 62.5,
  },
  {
    receipt_no: 'ADM/2026/0002',
    taken_at: '2026-08-04',
    applicant: 'A parent whose remark ran on for far longer than any column can reasonably show',
    amount: 800,
    seats: 12,
    share: null,
  },
];

const buffer = await buildReportWorkbook({
  schoolName: 'Sunrise Public School',
  title: 'Application fee payments',
  subtitle: 'Session 2026-27  ·  2 row(s)',
  columns,
  rows,
  caveats: ['Cancelled receipts are excluded.'],
});

const book = new ExcelJS.Workbook();
await book.xlsx.load(buffer as unknown as ArrayBuffer);
const sheet = book.worksheets[0];

/* -------------------------------------------------------------------------- */

console.log('The sheet itself');
eq('one sheet, named for the report', sheet.name, 'Application fee payments');
eq('title carries the school', sheet.getCell('A1').value, 'Sunrise Public School — Application fee payments');
eq('subtitle says what was asked for', sheet.getCell('A2').value, 'Session 2026-27  ·  2 row(s)');
eq('headers sit on row 3', sheet.getRow(3).getCell(1).value, 'Receipt no');
ok(
  'the header is frozen, so column names survive scrolling',
  sheet.views?.[0]?.state === 'frozen' && sheet.views?.[0]?.ySplit === 3,
  JSON.stringify(sheet.views),
);
ok('an autofilter is set over the data', Boolean(sheet.autoFilter), 'no autoFilter');

console.log('\nCells carry types, not strings');
const money = sheet.getRow(4).getCell(4);
eq('an amount is a Number', typeof money.value, 'number');
eq('…with its value intact', money.value, 1250.5);
ok('…under a rupee format', String(money.numFmt).includes('₹'), String(money.numFmt));
eq('…right-aligned', money.alignment?.horizontal, 'right');

const count = sheet.getRow(4).getCell(5);
eq('a count is a Number', typeof count.value, 'number');
// Indian grouping: 12,34,567 — what the passbook this is reconciled against uses.
eq('…with lakh grouping', count.numFmt, '#,##,##0');

const share = sheet.getRow(4).getCell(6);
// Excel's own 0.0% would multiply by 100 and report 6,250%.
eq('a percentage is not multiplied again', share.value, 62.5);
ok('…and prints its own sign', String(share.numFmt).includes('"%"'), String(share.numFmt));

console.log('\nDates are dates, on the school’s clock');
const stamp = sheet.getRow(4).getCell(2);
ok('a timestamp is a Date, not text', stamp.value instanceof Date, typeof stamp.value);
// 02:00 IST on the 3rd. Grouped by UTC this reads as the 2nd, and the day's
// collection total disagrees with the Day Book by whatever came in overnight.
eq(
  'a receipt taken at 2am IST stays on its own day',
  (stamp.value as Date).toISOString().slice(0, 10),
  '2026-08-03',
);
eq('…and keeps its time of day', (stamp.value as Date).toISOString().slice(11, 16), '02:00');
eq('…shown as a date, not a serial number', stamp.numFmt, 'dd-mmm-yyyy hh:mm');

const plain = sheet.getRow(5).getCell(2);
ok('a date-only column is a Date too', plain.value instanceof Date, typeof plain.value);
eq('…on the day it says', (plain.value as Date).toISOString().slice(0, 10), '2026-08-04');
eq('…with no time appended', plain.numFmt, 'dd-mmm-yyyy');

console.log('\nEmpty is empty');
eq('a null percentage is blank, not zero', sheet.getRow(5).getCell(6).value, null);

console.log('\nThe totals row recalculates');
const totals = sheet.getRow(6);
eq('labelled in the first column', totals.getCell(1).value, 'Total');
ok(
  'money is summed by formula, so filtering follows',
  String((totals.getCell(4).value as { formula?: string })?.formula) === 'SUM(D4:D5)',
  JSON.stringify(totals.getCell(4).value),
);
eq('and counts too', (totals.getCell(5).value as { formula?: string })?.formula, 'SUM(E4:E5)');
ok(
  'a percentage is NOT totalled — a column of percentages does not add up',
  totals.getCell(6).value === null || totals.getCell(6).value === undefined,
  JSON.stringify(totals.getCell(6).value),
);

console.log('\nColumns are sized to what is in them');
const widths = [1, 2, 3, 4, 5, 6].map((index) => sheet.getColumn(index).width ?? 0);
ok('the receipt number fits', widths[0] >= 'ADM/2026/0001'.length, String(widths[0]));
ok('a long remark is capped, not unbounded', widths[2] <= 44, String(widths[2]));
ok('…and wraps instead', sheet.getRow(5).getCell(3).alignment?.wrapText === true, 'no wrap');
ok('a narrow numeric column is not padded to a long one', widths[4] < widths[2], `${widths[4]} vs ${widths[2]}`);

console.log('\nThe notes travel with the numbers');
const text = [...Array(sheet.rowCount).keys()]
  .map((index) => String(sheet.getRow(index + 1).getCell(1).value ?? ''))
  .join('\n');
ok('“How to read this” is on the sheet', text.includes('How to read this'), text);
ok('…and so is each caveat', text.includes('Cancelled receipts are excluded.'), text);

console.log('\nAn empty report is still a report');
const emptyBook = new ExcelJS.Workbook();
await emptyBook.xlsx.load(
  (await buildReportWorkbook({
    schoolName: 'Sunrise Public School',
    title: 'Vacancy',
    columns,
    rows: [],
  })) as unknown as ArrayBuffer,
);
const emptySheet = emptyBook.worksheets[0];
eq('it keeps its headers', emptySheet.getRow(3).getCell(1).value, 'Receipt no');
ok(
  'and says so in words',
  String(emptySheet.getRow(4).getCell(1).value ?? '').startsWith('Nothing to report'),
  String(emptySheet.getRow(4).getCell(1).value),
);

console.log(
  failed === 0
    ? '\nG-XL: PASS — a file a school can sort, total and read.\n'
    : `\nG-XL: FAIL — ${failed} rule(s) broken.\n`,
);
process.exit(failed === 0 ? 0 : 1);
