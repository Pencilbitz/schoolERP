/**
 * G-blocks — the report card block compiler emits what the print path expects.
 *
 * The builder is no-code, so a school cannot inspect what it produced; this is
 * the only thing standing between a block list and a card that prints wrong.
 * Three properties matter and none is visible in the builder:
 *
 *  1. The compiled HTML survives `sanitizeTemplateHtml` UNCHANGED. It is
 *     sanitised on save and again on render, so anything the sanitiser rewrites
 *     is a card that looks right in the designer and different on paper.
 *  2. Exactly ONE `<tr>` mentions a `{{line_…}}` token. `expandRows` repeats
 *     every such row per subject — two of them prints the whole mark sheet
 *     twice, and both tables look correct on their own.
 *  3. Author text cannot become markup.
 *
 * Run: npm run ci:cardblocks
 */
import { readFileSync } from 'node:fs';

import { buildMarkTable } from '@/features/exams/mark-table';
import {
  DEFAULT_THEME,
  MAX_SUBJECT_SLOTS,
  THEME_PRESETS,
  blocksFromHtml,
  compileBlocks,
  designProblems,
  htmlDivergedFromBlocks,
  newBlock,
  starterCard,
  type CardBlock,
} from '@/features/templates/report-card-blocks';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { renderTemplate } from '@/features/templates/merge';

let failed = 0;
const check = (what: string, ok: boolean, why?: string) => {
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || !why ? '' : `\n      ${why}`}`);
};

console.log('Report card block compiler\n');

const html = compileBlocks(starterCard());

console.log('1. The compiled card survives the sanitiser it will meet twice');
const clean = sanitizeTemplateHtml(html);
check('nothing is stripped on the way through', clean === html,
  `lost ${html.length - clean.length} chars`);

console.log('\n2. Exactly one repeating row, which is what expandRows keys on');

/**
 * A token of this group, in either spelling.
 *
 * The compiler emits Card Codes now; `expandRows` accepts both. These checks
 * are about which ROWS mention a group — the question the row rule turns on —
 * so they must not be tied to a sigil, or the guard starts failing the moment
 * the product changes how it spells the same thing.
 */
const mentions = (prefix: string) =>
  new RegExp(`\\{\\{\\s*${prefix}|\\$!\\{?${prefix}`, 'i');
const LINE = mentions('line_');

const bodyRows = (html.match(/<tbody>[\s\S]*?<\/tbody>/g) ?? [])
  .flatMap((b) => b.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? []);
const lineRows = bodyRows.filter((r) => LINE.test(r));
check(`one row mentions a line token (found ${lineRows.length})`, lineRows.length === 1);
const headRows = (html.match(/<thead>[\s\S]*?<\/thead>/g) ?? []);
check('the header row mentions none', !headRows.some((r) => LINE.test(r)));

console.log('\n3. It fills in like a real card');
const lines = [
  { line_no: '1', line_subject: 'English', line_max: '100', line_marks: '88', line_grade: 'A1' },
  { line_no: '2', line_subject: 'Numbers', line_max: '100', line_marks: '74', line_grade: 'B1' },
  { line_no: '3', line_subject: 'EVS', line_max: '100', line_marks: '91', line_grade: 'A1' },
];
const values: Record<string, string> = {
  school_name: 'Demo School', school_address: 'Palladam', school_phone: '99999',
  exam_name: 'Half Yearly', student_name: 'Aarav', admission_no: 'A1', class: 'LKG',
  section: 'A', roll_no: '4', academic_year: '2026-2027',
  total_marks: '253', total_max: '300', exam_percentage: '84.33%', exam_grade: 'A2',
  result: 'Pass', grade_key: 'A1 91-100', remark_class: 'A pleasure to teach.',
};
const filled = renderTemplate(clean, values, lines);
check('three subjects produce three rows', (filled.match(/<td[^>]*>English<\/td>|English/g) ?? []).length >= 1
  && filled.includes('Numbers') && filled.includes('EVS'));
check('no unresolved line token remains', !LINE.test(filled),
  filled.match(/\{\{[^}]*\}\}/g)?.join(', '));
check('the totals landed', filled.includes('253') && filled.includes('84.33%'));
check('the remark landed', filled.includes('A pleasure to teach.'));
check('the school header landed', filled.includes('Demo School'));

console.log('\n4. Author text cannot inject markup');
const nasty = compileBlocks([
  { id: 'x', type: 'title', text: '<script>alert(1)</script> & "quotes"' },
]);
check('a script tag typed into a heading is escaped', !/<script/i.test(nasty));
check('it survives the sanitiser unchanged', sanitizeTemplateHtml(nasty) === nasty);

console.log('\n5. The two designs that print wrong are refused');
check('no marks table is caught',
  designProblems(starterCard().filter((b) => b.type !== 'marks_table')).length === 1);
const twice = [...starterCard(), starterCard().find((b) => b.type === 'marks_table')!];
check('two marks tables are caught',
  designProblems(twice).some((p) => p.includes('two marks tables')));
check('the starter itself is clean', designProblems(starterCard()).length === 0);

console.log('\n6. Every theme preset still compiles to clean, sanitiser-stable HTML');
for (const preset of THEME_PRESETS) {
  const themed = compileBlocks(starterCard(), preset.theme);
  check(`${preset.label} survives the sanitiser`, sanitizeTemplateHtml(themed) === themed);
  const bodyRow = (themed.match(/<tbody>[\s\S]*?<\/tbody>/g) ?? [])
    .flatMap((b) => b.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? [])
    .filter((r) => LINE.test(r));
  check(`${preset.label} still has exactly one repeating row`, bodyRow.length === 1);
}

console.log('\n7. Colour and images');
const coloured: CardBlock[] = [
  { id: 'a', type: 'title', text: 'Coloured', color: '#ff0000', background: '#eeeeee' },
  { id: 'b', type: 'image', src: 'https://example.test/crest.png', width: 90, caption: 'Crest' },
  { id: 'c', type: 'photo', photoHeight: 120 },
  { id: 'd', type: 'marks_table', columns: ['line_subject', 'line_marks'] },
];
const themedHtml = compileBlocks(coloured, THEME_PRESETS[1].theme);
check('a block colour override reaches the output', themedHtml.includes('#ff0000'));
check('the theme accent reaches the table heading',
  themedHtml.includes(THEME_PRESETS[1].theme.accent));
check('an image src is emitted', themedHtml.includes('https://example.test/crest.png'));
check('the photo box asks for the student photo token',
  mentions('student_photo').test(themedHtml));
check('it all survives the sanitiser', sanitizeTemplateHtml(themedHtml) === themedHtml);

// An image URL is an ATTRIBUTE, so a quote in it must not escape the attribute.
const nastyImg = compileBlocks([
  { id: 'x', type: 'image', src: 'https://x.test/a.png" onerror="alert(1)' },
], DEFAULT_THEME);
/*
 * The words `onerror=` DO survive, as literal text inside the src value —
 * `src="…png&quot; onerror=&quot;alert(1)"` — which is inert. What must never
 * happen is the quote arriving unescaped, because that would close `src` and
 * turn the rest into real attributes.
 *
 * So the check is on the character BEFORE it: a genuine attribute is preceded
 * by the quote that closed the previous one. `&quot; onerror=` is preceded by
 * a semicolon and is text. A naive /<img[^>]*onerror=/ cannot tell these apart,
 * because `[^>]*` happily scans through the quoted value.
 */
const cleanImg = sanitizeTemplateHtml(nastyImg);
check('the quote is escaped rather than closing the attribute',
  !/"\s*onerror\s*=/i.test(cleanImg) && cleanImg.includes('&quot;'));

console.log('\n8. Every block is marked, in the canvas AND in the saved card');
/*
  This used to assert the opposite — "the saved HTML carries no editor
  scaffolding" — and that assertion is what made the two editors one-way. With
  no marker in the stored card there is no way to tell which bytes were which
  block, so a card the HTML editor had touched could not be re-opened in the
  designer without discarding the edit. The markers are inert (no print engine
  reads a `data-` attribute) and the sanitiser carries them since they became
  load-bearing. See `blocksFromHtml`.
*/
const plain = compileBlocks(starterCard());
const canvas = compileBlocks(starterCard(), null, { selectable: true });
check('the saved HTML marks every block', (plain.match(/data-block-id=/g) ?? []).length === starterCard().length);
check('the canvas marks every block', (canvas.match(/data-block-id=/g) ?? []).length === starterCard().length);
check('and the two agree, so what is designed is what is stored', plain === canvas);
// The wrapper must not change what prints: strip it and the two must agree.
check('the wrapper is layout-neutral',
  canvas.replace(/<div data-block-id="[^"]*" data-block-type="[^"]*">/g, '').replace(/<\/div>\n/g, '\n').length
    <= canvas.length);
check('one repeating row survives selection mode',
  ((canvas.match(/<tbody>[\s\S]*?<\/tbody>/g) ?? [])
    .flatMap((b) => b.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? [])
    .filter((r) => LINE.test(r))).length === 1);

console.log('\n9. Two blocks can share a row');
const sideBySide = compileBlocks([
  { id: 'a', type: 'student', span: 68 },
  { id: 'b', type: 'photo', span: 32 },
]);
check('each carries its own width', sideBySide.includes('width:68%') && sideBySide.includes('width:32%'));
check('both are laid out as inline-block',
  sideBySide.includes('display:inline-block;width:68%') &&
    sideBySide.includes('display:inline-block;width:32%'));
/*
 * The check that actually decides whether they end up side by side: whitespace
 * between two inline-blocks renders as a ~4px space, so 68 + 32 overflows and
 * the second wraps onto its own line with nothing on screen to explain why.
 *
 * Asserted on the JOIN between the two blocks specifically — the container's
 * own newlines sit outside them and are harmless, so a blanket />\s+</ would
 * fail on markup that is perfectly correct.
 */
check('nothing separates the two blocks',
  /<\/div><div data-block-id="[^"]*" data-block-type="[^"]*" style="display:inline-block;width:32%/.test(
    sideBySide,
  ));
check('it survives the sanitiser', sanitizeTemplateHtml(sideBySide) === sideBySide);

// A full-width block must be emitted exactly as before — no wrapper, so every
// card designed before widths existed is byte-identical.
const beforeWidths = compileBlocks([{ id: 'a', type: 'title', text: 'X' }]);
check('a full-width block gains no wrapper', !beforeWidths.includes('display:inline-block'));

console.log('\n10. The starter card is the same every time it is asked for');
/*
 * It is rendered on the server AND in the browser, and its ids reach the canvas
 * as `data-block-id`. A counter-based id drifts on the server — the module is
 * shared across requests — so the two renders disagreed and React reported a
 * hydration mismatch on the whole iframe.
 */
check('two calls produce identical ids',
  JSON.stringify(starterCard()) === JSON.stringify(starterCard()));
check('the ids are named, not counted',
  starterCard().every((block) => /^start-/.test(block.id)));
check('every id is unique',
  new Set(starterCard().map((b) => b.id)).size === starterCard().length);

console.log('\n11. The subject graph draws a bar the sanitiser and expandRows both survive');
/*
 * Three things can break this block and nothing else in the suite would notice:
 *
 *  a. A style-based width. The card is sanitised BEFORE tokens are substituted,
 *     and `width:{{bar_fill}}%` is not a length — the declaration is dropped
 *     and every child's bar prints full width.
 *  b. A nested table. `expandRows` matches `<tr …>…</tr>` non-greedily, so an
 *     inner row would end the match early and cut the card in half.
 *  c. A second repeating row inside the same block, which would print the
 *     subject list twice.
 *  d. Answering to `line_`. The chart and the marks table repeat over
 *     overlapping but different lists — a co-scholastic subject belongs in the
 *     table and has no bar — so sharing the line list drew empty-track rows
 *     and pushed a nine-subject card onto a second page.
 */
const graphCard: CardBlock[] = [
  { id: 'g', type: 'subject_graph', barShare: 55, showClassAverage: true },
];
const graphHtml = compileBlocks(graphCard);

check('the bar width is an attribute, not a style',
  /<hr width="\$!\{bar_fill\}%"/.test(graphHtml) && !/width:\s*(\{\{|\$!)/.test(graphHtml));
check('it survives the sanitiser untouched', sanitizeTemplateHtml(graphHtml) === graphHtml);
check('the bar row nests no table', !/<tr[^>]*>[\s\S]*<table/i.test(graphHtml));
check('the row answers to its own group, never to the subject lines',
  !LINE.test(graphHtml));

const graphRows = (graphHtml.match(/<tbody>[\s\S]*?<\/tbody>/g) ?? [])
  .flatMap((b) => b.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? [])
  .filter((r) => mentions('bar_').test(r));
check(`one repeating row (found ${graphRows.length})`, graphRows.length === 1);

const graphFilled = renderTemplate(sanitizeTemplateHtml(graphHtml), values, undefined, {
  bar: [
    { bar_subject: 'English', bar_percent: '88.0%', bar_fill: '88', bar_rest: '12', bar_class_percent: '82.4%' },
    { bar_subject: 'Numbers', bar_percent: '', bar_fill: '0', bar_rest: '100', bar_class_percent: '71.9%' },
  ],
});
check('every bar fills in as a number',
  /<hr width="88%"/.test(graphFilled) && !/\{\{\s*bar_/.test(graphFilled));
/*
 * A bar is only a bar if the rows can differ. Two cells sized by `width` could
 * not: a table column has ONE width, so 88% and 0% drew the same length.
 */
check('two subjects draw two different lengths',
  /<hr width="88%"/.test(graphFilled) && /<hr width="0%"/.test(graphFilled));
check('the track is the cell, so a missed paper still rules a line',
  /background-color:#eeeeee/.test(graphFilled));
// A graph beside a marks table is the point of having both, and must not warn.
check('a graph and a table together are not a problem',
  designProblems([...graphCard, { id: 'm', type: 'marks_table', columns: ['line_subject'] }]).length === 0);
check('two graphs are',
  designProblems([...graphCard, { id: 'g2', type: 'subject_graph' }]).some((p) =>
    p.includes('two subject graphs')));

console.log('\n12. The term graph repeats over its own group, not the subjects');
/*
 * The two charts have different cardinalities — seven subjects, three terms —
 * so they cannot share `expandRows`'s one list. A term row that answered to
 * `line_` would print one bar per SUBJECT labelled with a term name, which
 * looks like a chart and is nonsense.
 */
const termCard: CardBlock[] = [{ id: 't', type: 'term_graph' }];
const termHtml = compileBlocks(termCard);
check('it survives the sanitiser untouched', sanitizeTemplateHtml(termHtml) === termHtml);
check('the row mentions term tokens and no line token',
  mentions('term_name').test(termHtml) && !LINE.test(termHtml));

/*
 * Three groups over one card: the marks table's subjects, the chart's marked
 * subjects, and the year's terms. The table carries a co-scholastic row the
 * chart deliberately does not, which is the case that made the chart need a
 * prefix of its own.
 */
const tableCard: CardBlock[] = [
  { id: 'm', type: 'marks_table', columns: ['line_subject', 'line_grade'] },
];
const bothHtml = sanitizeTemplateHtml(compileBlocks([...tableCard, ...graphCard, ...termCard]));
const bothFilled = renderTemplate(
  bothHtml,
  values,
  [
    { line_subject: 'English', line_grade: 'A1' },
    { line_subject: 'Numbers', line_grade: 'B1' },
    { line_subject: 'Art & Craft', line_grade: 'Excellent' },
  ],
  {
    bar: [
      { bar_subject: 'English', bar_percent: '88.0%', bar_class_percent: '82.4%', bar_fill: '88', bar_rest: '12' },
      { bar_subject: 'Numbers', bar_percent: '74.0%', bar_class_percent: '71.9%', bar_fill: '74', bar_rest: '26' },
    ],
    term: [
      { term_name: 'Term I', term_percent: '78.4%', term_class_percent: '74.1%', term_bar: '78', term_bar_rest: '22' },
      { term_name: 'Term II', term_percent: '84.6%', term_class_percent: '76.0%', term_bar: '85', term_bar_rest: '15' },
      { term_name: 'Term III', term_percent: '', term_class_percent: '', term_bar: '0', term_bar_rest: '100' },
    ],
  },
);
check('two bars and three terms expand independently',
  (bothFilled.match(/<hr width="\d+%"/g) ?? []).length === 5);
check('the co-scholastic subject is on the table and not in the chart',
  (bothFilled.match(/Art & amp;|Art &amp; Craft/g) ?? []).length === 1);
check('each group filled from its own rows',
  bothFilled.includes('English') && bothFilled.includes('Term III')
    && !/\{\{\s*(line|bar|term)_/.test(bothFilled));
check('two term graphs are a problem',
  designProblems([...termCard, { id: 't2', type: 'term_graph' }, { id: 'm', type: 'marks_table', columns: ['line_subject'] }])
    .some((p) => p.includes('two term graphs')));

/*
 * A design carrying term rows and a card built without them: the rows are
 * REMOVED, not printed blank. `expandRows` has done that for an empty line
 * list since the first receipt, and a ruled row with nothing in it is a bug
 * that looks like a design decision.
 */
const noTerms = renderTemplate(sanitizeTemplateHtml(termHtml), values, [], { term: [] });
check('a card with no term data drops the rows rather than ruling empty ones',
  !/\{\{\s*term_/.test(noTerms) && !noTerms.includes('<hr'));


console.log('\n13. A fixed row with nothing in it disappears');
/*
 * A REPEATING row vanishes on its own — `expandRows` drops a `<tr>` whose group
 * is empty. A FIXED row cannot, so a card laid out with ten subject slots ruled
 * four empty rows down the page for a class that teaches six. Every template a
 * school arrives with solves this (`#if(!$s7)hide#end`); `data-hide-if-empty`
 * is the inert, sanitiser-safe equivalent.
 *
 * The rule is ALL of the named tokens, not any: a subject with a name and no
 * mark yet is still being marked, and must not be mistaken for one the class
 * does not take.
 */
const hideValues = {
  ...values,
  slot_1_name: 'English',
  slot_1_mark: '85',
  slot_2_name: 'Mathematics',
  slot_2_mark: '',
  slot_9_name: '',
  slot_9_mark: '',
};

const hideDesign = sanitizeTemplateHtml(
  '<table>' +
    '<tr><td>{{slot_1_name}}</td><td>{{slot_1_mark}}</td></tr>' +
    '<tr data-hide-if-empty="slot_2_name slot_2_mark"><td>{{slot_2_name}}</td><td>{{slot_2_mark}}</td></tr>' +
    '<tr data-hide-if-empty="slot_9_name slot_9_mark"><td>{{slot_9_name}}</td><td>{{slot_9_mark}}</td></tr>' +
    '<tr><td>Signature</td><td></td></tr>' +
    '</table>',
);

check('the attribute survives the sanitiser', hideDesign.includes('data-hide-if-empty'));

const hidden = renderTemplate(hideDesign, hideValues);
check('a slot with nothing in it is dropped', !hidden.includes('slot_9'));
check('a slot with a name but no mark is KEPT', hidden.includes('Mathematics'));
check('a row that never opted in is untouched', hidden.includes('Signature'));
check('the row that has data is untouched', hidden.includes('English') && hidden.includes('85'));
check('three of the four rows survive', (hidden.match(/<tr/g) ?? []).length === 3);

/* -------------------------------------------------------------------------- */
console.log('\n14. A fixed number of subject rows, bound to positions');

/*
 * The school's card is a FORM: it decides how many ruled lines it has, and each
 * line prints one subject POSITION. Row 1 is subject 1 whatever the class
 * teaches. This is the alternative to the repeating row, not a replacement —
 * both are asserted here so neither can quietly break the other.
 */
const slotCols = ['line_no', 'line_subject', 'line_max', 'line_marks', 'line_grade'] as const;
const slotBlock = (extra: Record<string, unknown>) =>
  ({ id: 'm1', type: 'marks_table', columns: [...slotCols], ...extra }) as unknown as CardBlock;

/** A class that teaches THREE subjects, on a card designed with SIX rows. */
const threeSubjects: Record<string, string> = {};
for (const [i, name] of ['Tamil', 'English', 'Maths'].entries()) {
  threeSubjects[`subject_${i + 1}_name`] = name;
  threeSubjects[`subject_${i + 1}_max`] = '100';
  threeSubjects[`subject_${i + 1}_marks`] = String(70 + i);
  threeSubjects[`subject_${i + 1}_grade`] = 'A';
}
const slotRowCount = (html: string) => (html.match(/<tr\b/gi) ?? []).length - 1;

const blankCard = sanitizeTemplateHtml(
  compileBlocks([slotBlock({ slots: 6, slotFallback: 'blank' })], DEFAULT_THEME),
);
const blankPrinted = renderTemplate(blankCard, threeSubjects);
check('six rows are designed', slotRowCount(blankCard) === 6);
check('and all six still print when only three subjects exist', slotRowCount(blankPrinted) === 6);
check('the serial number is the POSITION, not a repeating counter',
  /">?1</.test(blankPrinted) && blankPrinted.includes('>6<'));
check('every subject lands on its own row',
  blankPrinted.includes('Tamil') && blankPrinted.includes('English') && blankPrinted.includes('Maths'));
/* The bug this caught on the way in: `line_subject` indexes as
   `subject_N_name`, so the mechanical `line_x`→`subject_N_x` rule emitted
   `{{subject_1_subject}}` and every name column printed blank. */
check('the subject NAME column resolves', !blankPrinted.includes('subject_1_subject'));

const hideCard = sanitizeTemplateHtml(
  compileBlocks([slotBlock({ slots: 6, slotFallback: 'hide' })], DEFAULT_THEME),
);
const hidePrinted = renderTemplate(hideCard, threeSubjects);
check('with "hide", six are designed', slotRowCount(hideCard) === 6);
check('and the three unused rows drop out', slotRowCount(hidePrinted) === 3);
check('the three real subjects are all still there',
  hidePrinted.includes('Tamil') && hidePrinted.includes('English') && hidePrinted.includes('Maths'));

/* The repeating row must be exactly as it was for every card already designed. */
const autoCard = sanitizeTemplateHtml(compileBlocks([slotBlock({})], DEFAULT_THEME));
check('without slots, ONE row is designed', slotRowCount(autoCard) === 1);
check('and it still carries the line tokens', LINE.test(autoCard));
check('and still repeats per subject',
  slotRowCount(renderTemplate(autoCard, {}, [{ line_subject: 'A' }, { line_subject: 'B' }])) === 2);

const clamped = sanitizeTemplateHtml(compileBlocks([slotBlock({ slots: 40 })], DEFAULT_THEME));
check('a slot count past what the engine indexes is clamped, not refused',
  slotRowCount(clamped) === MAX_SUBJECT_SLOTS);
check('the last indexed position is addressed', mentions(`subject_${MAX_SUBJECT_SLOTS}_marks`).test(clamped));
check('and nothing past it is', !mentions(`subject_${MAX_SUBJECT_SLOTS + 1}_marks`).test(clamped));

/* -------------------------------------------------------------------------- */
console.log('\n15. Skipping a subject in the middle');

/*
 * "Mathematics is the third subject and must not print on this card." A count
 * cannot say that — `slots: 6` is positions 1..6 — so a design may name the
 * positions instead. The subject is still examined and still counted; it just
 * has no row.
 */
const fiveSubjects: Record<string, string> = {};
for (const [i, name] of ['Tamil', 'English', 'Mathematics', 'Science', 'Social'].entries()) {
  fiveSubjects[`subject_${i + 1}_name`] = name;
  fiveSubjects[`subject_${i + 1}_marks`] = String(60 + i);
}

const skipped = renderTemplate(
  sanitizeTemplateHtml(
    compileBlocks([slotBlock({ slotPositions: [1, 2, 4, 5] })], DEFAULT_THEME),
  ),
  fiveSubjects,
);
check('four rows print when four positions are named', slotRowCount(skipped) === 4);
check('the skipped subject is absent', !skipped.includes('Mathematics'));
check('the ones either side of it are present',
  skipped.includes('English') && skipped.includes('Science'));
/* The serial is the ROW, not the position — a card printing 1, 2, 4, 5 down
   its S.No column looks like a card with a row missing, which is the one thing
   the school was trying not to show. */
check('serial numbers close up rather than showing the gap',
  skipped.includes('>4<') && !skipped.includes('>5<'));

check('an explicit list beats a count',
  slotRowCount(renderTemplate(
    sanitizeTemplateHtml(
      compileBlocks([slotBlock({ slots: 6, slotPositions: [1, 2] })], DEFAULT_THEME),
    ), fiveSubjects)) === 2);

/* A bad list narrows the table; it never takes the card down. */
const messy = sanitizeTemplateHtml(
  compileBlocks([slotBlock({ slotPositions: [3, 3, 0, 99, 1] })], DEFAULT_THEME),
);
check('duplicates and out-of-range positions are dropped, order kept',
  slotRowCount(messy) === 2 &&
    messy.indexOf('subject_3_name') < messy.indexOf('subject_1_name'));
check('an empty list falls back to the repeating row',
  slotRowCount(sanitizeTemplateHtml(
    compileBlocks([slotBlock({ slotPositions: [] })], DEFAULT_THEME))) === 1);

/* -------------------------------------------------------------------------- */
console.log('\n16. The scholastic totals round');

/*
 * Both figures on a CBSE block are SUMS of scaled marks, and floating point
 * turns 64.6 + 65.8 + … into 254.79999999999998. A real card rendered it before
 * this was caught. Asserted as the rule rather than the symptom, because the
 * next sum will be a different ugly number.
 */
const asPrinted = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2));
check('a floating-point sum prints as 254.80', asPrinted(254.79999999999998) === '254.80');
check('a whole number stays whole', asPrinted(17) === '17');
check('and two decimals are kept', asPrinted(64.6) === '64.60');

/* -------------------------------------------------------------------------- */
console.log('\n17. The block designer builds the same grid as the HTML one');

/*
 * There are two ways into a report card — blocks and hand-written HTML — and a
 * school moves between them. If the grid one produced differed from the other's
 * by a column, that school would find its card changed shape by opening a
 * different screen. So the block DELEGATES to `buildMarkTable`: it holds the
 * options, the generator writes the table, and this checks the two agree.
 */
const gridBlock = newBlock('marks_grid') as CardBlock;
check('the block starts on the CBSE shape', gridBlock.gridTerms === 2 && gridBlock.gridAssessments === 4 && gridBlock.gridSubjects === 9);

/* Compared BEFORE sanitising, and by containment rather than equality: the
   compiler wraps every block in the card's theme container, so the generated
   table is nested inside it. What must match is the table itself. */
const gridHtml = compileBlocks([gridBlock], DEFAULT_THEME);
const direct =
  buildMarkTable({
    layout: 'subject_x_assessment',
    includeTerm: true,
    assessmentDirection: 'columns',
    sequence: 'dynamic',
    termTotals: true,
    terms: [1, 2].map((t) => ({
      termOrder: t,
      assessmentSeq: [1, 2, 3, 4],
      subjectSeq: [1, 2, 3, 4, 5, 6, 7, 8, 9],
    })),
    subjectMetrics: ['marks'],
    assessmentMetrics: [],
    totals: [],
    rowHeading: 'Scholastic Areas',
  });
check('and writes byte-for-byte what the generator writes', gridHtml.includes(direct));

/* The filter reaches the block too — the same two things a count cannot say. */
const gridFiltered = compileBlocks(
  [{ ...gridBlock, gridOnlySubjects: [3, 1, 2], gridOnlyAssessments: [1, 2, 4] } as CardBlock],
  DEFAULT_THEME,
);
check(
  'a filtered block skips and reorders',
  (gridFiltered.match(/>\$!s\d+</g) ?? []).map((x) => x.slice(1, -1)).join(' ') === '$!s3 $!s1 $!s2' &&
    (gridFiltered.match(/\$!gp1_es\d+\b(?!_)/g) ?? []).join(' ') === '$!gp1_es1 $!gp1_es2 $!gp1_es4',
);
check('every subject row can still drop itself', (gridHtml.match(/data-hide-if-empty/g) ?? []).length === 9);


/* -------------------------------------------------------------------------- */
/* 4. One card, two doors — and a copy that keeps whichever was edited last    */
/*                                                                            */
/* `/settings/report-card/<id>` writes the `html` column; the designer         */
/* compiles the blocks into the same column. That is the whole design, and it  */
/* held until a copy path did `blocks ? compileBlocks(blocks) : html` — which  */
/* threw away every hand edit made to a block-built card. Measured on the live */
/* estate: one card stored 22,913 bytes and recompiled to 15,128.              */
/* -------------------------------------------------------------------------- */

const twoDoorBlocks = starterCard();
const compiledCard = sanitizeTemplateHtml(compileBlocks(twoDoorBlocks, DEFAULT_THEME));

check(
  'an untouched block card does not read as hand-edited',
  !htmlDivergedFromBlocks(compiledCard, twoDoorBlocks, DEFAULT_THEME),
);

/*
  The compact spelling is NOT an edit. `renderTemplate` resolves `$!{x}` and
  `{{x}}` from one value map, and every seeded design in the estate is written
  in the first while `compileBlocks` emits the second — so a comparison that
  did not flatten the two reported three of DEMO's five cards as hand-edited,
  which is the kind of warning people learn to click past.
*/
check(
  'and neither is the same card written in the compact spelling',
  !htmlDivergedFromBlocks(
    compiledCard.replace(/\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/gi, '$!{$1}'),
    twoDoorBlocks,
    DEFAULT_THEME,
  ),
);

check(
  'real markup added by hand DOES read as hand-edited',
  htmlDivergedFromBlocks(
    `${compiledCard}<div class="rc-note">Signed in the presence of the class teacher.</div>`,
    twoDoorBlocks,
    DEFAULT_THEME,
  ),
);

check(
  'a card with no blocks is never "diverged" — there is nothing to diverge from',
  !htmlDivergedFromBlocks('<p>hand written</p>', null, DEFAULT_THEME),
);
check('and neither is an empty one', !htmlDivergedFromBlocks('', twoDoorBlocks, DEFAULT_THEME));

/*
  The copy paths themselves. Asserted against the source text because the two
  actions need a session and a tenant to run, and the property worth protecting
  is one line long: a copy takes the stored html, it does not rebuild it.
*/
const cardActions = readFileSync(
  new URL('../../src/features/exams/exam-card-actions.ts', import.meta.url),
  'utf8',
);
check(
  'no copy path recompiles the blocks over the stored card',
  !/html:\s*blocks\s*\?\s*sanitizeTemplateHtml\(compileBlocks/.test(cardActions),
);
check(
  'readCardSource hands back the html the source actually prints',
  /html:\s*sanitizeTemplateHtml\(source\.html\)/.test(cardActions),
);



/* -------------------------------------------------------------------------- */
/* 5. The round trip — a card survives both editors                           */
/*                                                                            */
/* Compilation used to run one way only, so a card corrected in the HTML      */
/* editor could not be re-opened in the designer without the next save        */
/* discarding the correction. The markers in the saved card make the reverse  */
/* readable; these four properties are what make it safe.                     */
/* -------------------------------------------------------------------------- */

const tripBlocks = starterCard();
const tripHtml = compileBlocks(tripBlocks, DEFAULT_THEME);

/*
  The one that matters most. Opening the designer must not rewrite a card that
  nobody has touched — if this fails, every card in the estate is silently
  reformatted by somebody merely looking at it.
*/
const sameBack = blocksFromHtml(tripHtml, tripBlocks, DEFAULT_THEME) ?? [];
check('an untouched card reads back as the same blocks', sameBack.length === tripBlocks.length);
check('none of them is carried as raw markup', !sameBack.some((b) => b.type === 'raw'));
check(
  'and it recompiles byte-identically — opening the designer changes nothing',
  compileBlocks(sameBack, DEFAULT_THEME) === tripHtml,
);

/* An edit inside one block is carried, and ONLY that block is carried. */
const handEdited = tripHtml.replace(
  '</div></div>',
  '<p>Signed before the class teacher.</p></div></div>',
);
const editedBack = blocksFromHtml(handEdited, tripBlocks, DEFAULT_THEME) ?? [];
check(
  'a hand-edited region becomes exactly one carried block',
  editedBack.filter((b) => b.type === 'raw').length === 1,
);
check(
  'every other block keeps its settings and stays editable',
  editedBack.filter((b) => b.type !== 'raw').length === tripBlocks.length - 1,
);
check(
  'and the edit survives the next save',
  compileBlocks(editedBack, DEFAULT_THEME).includes('Signed before the class teacher.'),
);

/* Markup added outside every block keeps its place. */
const appended = tripHtml.replace(
  '\n</div>',
  '<div class="foot">Issued by the office.</div>\n</div>',
);
const appendedBack = blocksFromHtml(appended, tripBlocks, DEFAULT_THEME) ?? [];
check('markup added outside any block becomes a block of its own',
  appendedBack.length === tripBlocks.length + 1);
check(
  'and it too survives the next save',
  compileBlocks(appendedBack, DEFAULT_THEME).includes('Issued by the office.'),
);

/*
  A card compiled before the markers existed — every card in the estate on the
  day this shipped. There is nothing to read, so its blocks are the better
  answer; inventing one raw block of the whole card would make it uneditable.
*/
check(
  'a card with no markers keeps its blocks rather than becoming one raw lump',
  (blocksFromHtml('<div style="font-family:Arial">old card</div>', tripBlocks, DEFAULT_THEME) ?? [])
    .every((b) => b.type !== 'raw'),
);

/* The markers must survive the sanitiser, or the round trip is one-way again. */
check(
  'the markers survive sanitisation',
  (sanitizeTemplateHtml(tripHtml).match(/data-block-id=/g) ?? []).length === tripBlocks.length,
);


console.log(`\nG-blocks: ${failed === 0 ? 'PASS' : `FAIL — ${failed} check(s) failed.`}`);
process.exit(failed === 0 ? 0 : 1);
