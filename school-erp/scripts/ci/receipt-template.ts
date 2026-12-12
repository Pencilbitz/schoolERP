/**
 * G11 — the fee receipt template rules.
 *
 * A receipt template is HTML a school edits, stored, sanitised, and then merged
 * with real values onto paper a parent takes away. Three things about that
 * pipeline are invisible until somebody prints, and all three have already been
 * wrong in this repo:
 *
 *   1. **What the sanitiser keeps.** The starters originally carried one
 *      `<style>` block and tidy class names. `style` is a forbidden TAG, so the
 *      block was stripped on the first save and every border, the black table
 *      head and the centred school name went with it — leaving classes pointing
 *      at nothing. Nobody would see that until a school opened its design,
 *      pressed Save, and printed.
 *
 *   2. **That the particulars row repeats.** One `<tr>` becomes one row per fee
 *      head. If the expansion breaks, a receipt prints the first line only, and
 *      the parent's copy quietly understates what was paid.
 *
 *   3. **That merged values are not read as markup or as tokens.** Values come
 *      from user data — a fee head is named by the school — and rendering now
 *      runs in two passes, so pass one's output is pass two's input.
 *
 * These assertions run against the real modules, not copies.
 *
 *   node --experimental-strip-types --import ./scripts/ci/alias-register.mjs \
 *        scripts/ci/receipt-template.ts
 */
import { RECEIPT_STARTERS } from '../../src/features/fees/receipt-starters.ts';
import {
  allTokensIn as tokensIn,
  RECEIPT_LINE_FIELDS,
  renderTemplate,
} from '../../src/features/templates/merge.ts';
import { sanitizeTemplateHtml } from '../../src/lib/html/sanitize-template.ts';

let failures = 0;

function check(condition: boolean, description: string, detail = '') {
  if (condition) {
    console.log(`  ✓ ${description}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${description}${detail ? ` — ${detail}` : ''}`);
  }
}

const SAMPLE = [
  { line_no: '1', line_particular: 'Tuition Fee', line_installment: 'April', line_amount: '4,500.00' },
  { line_no: '2', line_particular: 'Transport Fee', line_installment: 'April', line_amount: '1,200.00' },
  { line_no: '3', line_particular: 'Examination Fee', line_installment: 'Full year', line_amount: '800.00' },
];

console.log('G11 — fee receipt templates\n');

/* -------------------------------------------------------------------------- */
console.log('1. The starters survive the sanitiser with their design intact');

for (const starter of RECEIPT_STARTERS) {
  const source = starter.html(starter.sizes[0]);
  const clean = sanitizeTemplateHtml(source);

  check(
    !source.includes('<style'),
    `${starter.name}: carries no stylesheet`,
    'a <style> block is a forbidden tag and is stripped on the first save',
  );
  check(clean.includes('border:1px solid #333'), `${starter.name}: cell borders survive`);
  check(clean.includes('background:#111'), `${starter.name}: the table head survives`);
  check(clean.includes('font-weight:bold'), `${starter.name}: emphasis survives`);

  // Every token the design references must be one the print path can answer.
  const known = new Set([
    ...RECEIPT_LINE_FIELDS.map((field) => field.token),
    'school_name', 'school_address', 'school_phone', 'school_email',
    'receipt_no', 'payment_date', 'date', 'academic_year',
    'student_name', 'admission_no', 'class', 'section',
    'father_name', 'mother_name', 'parent_name', 'phone', 'email', 'address',
    'fee_for', 'fee_amount', 'amount_words', 'payment_mode', 'reference_no', 'remark',
    /* 0317's split tender. The starters print this rather than `payment_mode`
       — a payment that arrived in two modes has no single one — and
       `receipt-print.ts` fills it for every receipt, split or not. It was added
       to the designs and not to this list, so the guard has been failing on
       three starters that are correct. */
    'payment_summary', 'payment_modes',
    /* 0542's breakdown bands. The penalty has been recorded since 0064 and the
       concession since 0542, and `receipt-print.ts` answers all three on every
       receipt — blank where there is nothing to say, which is what the `#if`
       around each band tests. */
    'total_concession', 'concession_names', 'total_fine',
  ]);
  const unknown = tokensIn(clean).filter((token) => !known.has(token));
  check(
    unknown.length === 0,
    `${starter.name}: every token resolves at print time`,
    unknown.join(', '),
  );
}

/* -------------------------------------------------------------------------- */
console.log('\n2. The particulars row repeats');

for (const starter of RECEIPT_STARTERS) {
  const clean = sanitizeTemplateHtml(starter.html(starter.sizes[0]));
  const copies = starter.copies.length;
  const printed = renderTemplate(clean, { fee_amount: '6,500.00' }, SAMPLE);

  for (const line of SAMPLE) {
    const seen = printed.split(line.line_particular).length - 1;
    check(
      seen === copies,
      `${starter.name}: “${line.line_particular}” on all ${copies} copies`,
      `found ${seen}`,
    );
  }
  check(!printed.includes('{{line_'), `${starter.name}: no line token left behind`);
  check(printed.includes('6,500.00'), `${starter.name}: the total is still substituted`);
}

/* -------------------------------------------------------------------------- */
console.log('\n2b. The concession and late-fee bands appear only when true (0542)');

/*
 * The failure this guards is the whole reason the bands are behind `#if` rather
 * than printed unconditionally: a school that gives no concessions must not hand
 * a parent a receipt reading "Concession allowed:" with nothing after it, and
 * must not hand them one reading "Concession allowed: {{total_concession}}"
 * either — an unanswered token prints ITSELF (see `renderTemplate`), which is
 * how three tokens ended up on paper the last time a fee document grew a line
 * the print path did not fill.
 */
for (const starter of RECEIPT_STARTERS) {
  const clean = sanitizeTemplateHtml(starter.html(starter.sizes[0]));
  const copies = starter.copies.length;

  const quiet = renderTemplate(
    clean,
    { fee_amount: '6,500.00', total_concession: '', concession_names: '', total_fine: '' },
    SAMPLE,
  );

  check(
    !quiet.includes('Concession allowed'),
    `${starter.name}: no concession band on a receipt with no concession`,
  );
  check(
    !quiet.includes('late fee'),
    `${starter.name}: no late-fee band on a receipt with no penalty`,
  );
  check(
    !quiet.includes('{{') && !quiet.includes('$!'),
    `${starter.name}: and no token is left on the paper either`,
  );

  const loud = renderTemplate(
    clean,
    {
      fee_amount: '6,500.00',
      total_concession: '1,700.00',
      concession_names: 'Staff ward · Sibling',
      total_fine: '200.00',
    },
    SAMPLE,
  );

  check(
    loud.split('Concession allowed: 1,700.00').length - 1 === copies,
    `${starter.name}: the concession prints on all ${copies} copies`,
  );
  check(
    loud.includes('Staff ward · Sibling'),
    `${starter.name}: and names the schemes, so a family can check it`,
  );
  check(
    loud.split('Of which late fee: 200.00').length - 1 === copies,
    `${starter.name}: the penalty prints on all ${copies} copies`,
  );
}

/* -------------------------------------------------------------------------- */
console.log('\n3. The expansion rule itself');

const table =
  '<table><tr><td>{{line_particular}}</td></tr><tr><td>Total {{fee_amount}}</td></tr></table>';

check(
  renderTemplate(table, { fee_amount: '9' }, []) === '<table><tr><td>Total 9</td></tr></table>',
  'with no lines the repeating row is removed and the rest is left alone',
);
check(
  renderTemplate(table, { fee_amount: '9' }, [
    { line_particular: 'A' },
    { line_particular: 'B' },
  ]).includes('<td>A</td></tr><tr><td>B</td>'),
  'two lines produce two rows, in order',
);
check(
  renderTemplate('<tr><td>{{line_no}}</td></tr>', {}, [{}]).includes('{{line_no}}'),
  'a line token with no value is left visible rather than blanked',
);
check(
  renderTemplate('<tr><td>x</td></tr>', {}, []) === '<tr><td>x</td></tr>',
  'a row with no line token is left exactly as written',
);

/* -------------------------------------------------------------------------- */
console.log('\n4. Merged values are text, not markup and not tokens');

const nasty = renderTemplate('<table><tr><td>{{line_particular}}</td></tr></table>', {}, [
  { line_particular: '<img src=x onerror=alert(1)>' },
]);
check(!nasty.includes('<img'), 'a fee head containing a tag is escaped');

const recursive = renderTemplate('<table><tr><td>{{line_particular}}</td></tr></table>', {
  amount_words: 'Nine Hundred Only',
}, [{ line_particular: '{{amount_words}}' }]);
check(
  !recursive.includes('Nine Hundred Only'),
  'a fee head named after another token is not substituted a second time',
  recursive,
);

const documentPass = renderTemplate('<p>{{remark}}</p>', { remark: '{{amount_words}}' });
check(
  !documentPass.includes('Nine'),
  'the same holds for document-wide values',
  documentPass,
);

/* -------------------------------------------------------------------------- */
console.log(
  failures === 0
    ? '\nG11: PASS — a designed receipt prints what the school laid out.'
    : `\nG11: FAIL — ${failures} problem(s).`,
);
process.exit(failures === 0 ? 0 : 1);
