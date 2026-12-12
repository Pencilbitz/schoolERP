/**
 * G8 — what a CSV export is allowed to contain.
 *
 * Exports leave the building. They are opened in Excel on a bursar's laptop, on
 * a trustee's phone, in a bank's back office — none of which this codebase
 * controls, and all of which will happily evaluate a formula somebody typed
 * into an admission form.
 *
 * `src/lib/csv.ts` has no DOM and no imports precisely so this file can call it
 * directly:
 *
 *   node --experimental-strip-types scripts/ci/csv-rules.ts
 */
import { csvCell, toCsv } from '../../src/lib/csv.ts';

let failed = 0;
function eq(what: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${what}${ok ? '' : `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`);
}

console.log('G8 — CSV export\n');

console.log('Ordinary values pass through');
eq('plain text', csvCell('Tuition Fee'), 'Tuition Fee');
eq('a number stays a number', csvCell(1250), '1250');
eq('null is empty, not "null"', csvCell(null), '');
eq('undefined is empty', csvCell(undefined), '');

console.log('\nRFC 4180 quoting');
eq('a comma forces quotes', csvCell('Sharma, Ravi'), '"Sharma, Ravi"');
eq('a quote is doubled', csvCell('Ravi "Chotu" Sharma'), '"Ravi ""Chotu"" Sharma"');
eq('a newline forces quotes', csvCell('line one\nline two'), '"line one\nline two"');

console.log('\nFormula injection — the reason this guard exists');
// Excel, LibreOffice and Sheets all evaluate these. The values come from
// parents: a name, a remark, a reference number typed at a counter.
eq('= is defused', csvCell('=1+1'), "'=1+1");
eq('+ is defused', csvCell('+Ravi'), "'+Ravi");
eq('- is defused', csvCell('-500 refund'), "'-500 refund");
eq('@ is defused', csvCell('@SUM(A1:A9)'), "'@SUM(A1:A9)");
// Neither of these contains a comma, a quote or a newline, so neither needs
// RFC 4180 quoting — only the apostrophe that stops the spreadsheet evaluating
// them. Quoting a cell that does not need it is noise in the file.
eq('tab is defused', csvCell('\tcmd'), "'\tcmd");
eq('the classic payload', csvCell("=cmd|'/c calc'!A1"), "'=cmd|'/c calc'!A1");
// Quoting alone is not a defence: the parser strips the quotes, then evaluates.
eq('a defused cell that also needs quotes gets both', csvCell('=A1,B1'), '"\'=A1,B1"');
// A negative amount we computed is arithmetic, not an attack, and must stay
// summable in the spreadsheet.
eq('a negative NUMBER is left alone', csvCell(-500), '-500');

console.log('\nThe file itself');
const sheet = toCsv(['Receipt', 'Amount'], [['RCP0001', 1500], ['RCP0002', 250]]);
eq('starts with a BOM, or Excel mangles Hindi names', sheet.slice(0, 1), '﻿');
eq('CRLF line endings', sheet.includes('\r\n'), true);
eq(
  'header then rows, in order',
  sheet.replace('﻿', '').split('\r\n'),
  ['Receipt,Amount', 'RCP0001,1500', 'RCP0002,250'],
);
eq('an empty sheet still carries its header', toCsv(['A'], []).replace('﻿', ''), 'A');

console.log(
  failed === 0
    ? '\nG8: PASS — exports carry data, not instructions.\n'
    : `\nG8: FAIL — ${failed} rule(s) broken.\n`,
);
process.exit(failed === 0 ? 0 : 1);
