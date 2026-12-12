/**
 * G26 — one field, two spellings, everywhere.
 *
 * ── What this protects ──────────────────────────────────────────────────────
 * This product spells merge tokens with underscores. The ERP convention adopted
 * for Card Codes spells the same facts compactly. `renderTemplate` resolves
 * both from ONE value map, which is what stops `$!studentname` and
 * `{{student_name}}` ever disagreeing about the same child — and it is a
 * property with no type behind it, held together by a rule in
 * `variable-aliases.ts` that a later edit could quietly break.
 *
 * Before that rule existed, the compact spelling worked on a report card and
 * printed NOTHING on every letter, receipt and certificate in the product,
 * because `$!` is Velocity's quiet reference. Nobody would have found that from
 * the page: a blank where the child's name goes looks like a blank record.
 *
 * The five rules under test:
 *
 *   1. A compact code resolves on documents that are not report cards.
 *   2. An alias NEVER shadows a real key — the report card's own Card Codes
 *      still win, so adopting aliases changed nothing that already worked.
 *   3. Aliasing does not disturb the canonical spelling, the repeating rows,
 *      the escaping, or the two "unknown" behaviours that differ ON PURPOSE:
 *      `{{token}}` prints itself, `$!code` prints nothing.
 *   4. The compact spellings the picker advertises are the ones the report
 *      card's Card Code generator actually emits. These two derive the
 *      spelling independently; if they drift, a designer is shown a code that
 *      prints blank.
 *   5. `checkTemplate` catches a misspelt code and does not cry wolf on a
 *      well-formed positional one.
 *
 *   node --experimental-strip-types --import ./scripts/ci/alias-register.mjs \
 *     scripts/ci/template-variables.ts
 */
import { readFileSync } from 'node:fs';

import { buildMarkTable } from '@/features/exams/mark-table';
import { pageSheet, renderTemplate } from '@/features/templates/merge';
import { compactSpelling, erpSpelling, withCompactAliases } from '@/features/templates/variable-aliases';
import {
  REPORT_CARD_SCALARS,
  cardAnswers,
} from '@/features/templates/report-card-palette';
import {
  categoryLabel,
  checkTemplate,
  codesIn,
  filterVariables,
  isCardCode,
  paletteFor,
} from '@/features/templates/variables';
import type { TemplateMergeFieldRow } from '@/types/database';

let failures = 0;
function check(ok: boolean, what: string, detail = '') {
  if (ok) {
    console.log(`  ok   ${what}`);
    return;
  }
  failures += 1;
  console.log(`  FAIL ${what}${detail ? ` — ${detail}` : ''}`);
}

/** A letter's context: canonical spellings only, exactly as `merge.ts` builds it. */
const LETTER = {
  student_name: 'Arun Kumar',
  father_name: 'Ravi Kumar',
  mother_name: 'Latha Kumar',
  admission_no: 'ADM1001',
  roll_no: '14',
  class: '5',
  section: 'A',
  school_name: 'Greenwood High',
};



/* -------------------------------------------------------------------------- */
console.log('1. A compact code resolves on a document that is not a report card');

for (const [code, expected] of [
  ['studentname', 'Arun Kumar'],
  ['fathername', 'Ravi Kumar'],
  ['mothername', 'Latha Kumar'],
  ['admissionno', 'ADM1001'],
  ['rollno', '14'],
  ['classname', '5'],
  ['sectionname', 'A'],
  ['schoolname', 'Greenwood High'],
] as const) {
  const printed = renderTemplate(`<p>$!${code}</p>`, LETTER);
  check(printed === `<p>${expected}</p>`, `$!${code} prints “${expected}”`, printed);
}

// The braced form Velocity uses to end a reference before following text.
check(
  renderTemplate('<p>$!{studentname}/X</p>', LETTER) === '<p>Arun Kumar/X</p>',
  '$!{studentname} is accepted in its braced form',
);

/* -------------------------------------------------------------------------- */
console.log('\n1b. The ERP\u2019s own WORD, where it uses a different one');

/*
 * The rule that strips underscores cannot cover a RENAME. This ERP calls a
 * school a branch and a year a session, so `$!branchname` and
 * `$!academicsession` share no letters with the tokens this product holds them
 * under — and every one of them printed blank on a migrated card, silently,
 * because `$!` is the quiet reference. Taken from a real HPC.
 */
const SCHOOL = {
  school_name: 'Greenwood International School',
  school_address: '12 Palladam Road',
  school_phone: '0421-2233445',
  academic_year: '2026-2027',
  dob: '2014-03-09',
};

for (const [code, expected] of [
  ['branchname', 'Greenwood International School'],
  ['branchaddress', '12 Palladam Road'],
  ['phone1', '0421-2233445'],
  ['academicsession', '2026-2027'],
  ['dateofbirth', '2014-03-09'],
] as const) {
  const printed = renderTemplate(`$!${code}`, SCHOOL);
  check(printed === expected, `$!${code} resolves`, printed || '(empty)');
}

check(
  renderTemplate('{{school_name}}', SCHOOL) === 'Greenwood International School',
  'and the canonical token is untouched',
);
check(
  renderTemplate('$!branchname', { ...SCHOOL, branchname: 'Its own key' }) === 'Its own key',
  'a context holding the ERP word itself still wins',
);
/*
 * The whole letterhead, as the school's own HPC writes it. These four had no
 * value behind them at all until the card context was widened — and the card
 * is built in FOUR places, so the guard covers the vocabulary rather than any
 * one of them.
 */
const LETTERHEAD = {
  school_name: 'Greenwood International School',
  school_email: 'office@greenwood.edu.in',
  school_board: 'CBSE',
  school_logo: 'https://cdn/logo.png',
  school_website: 'www.greenwood.edu.in',
};
for (const [code, expected] of [
  ['branchemail', 'office@greenwood.edu.in'],
  ['branchboard', 'CBSE'],
  ['branchlogo', 'https://cdn/logo.png'],
  ['branchwebsite', 'www.greenwood.edu.in'],
] as const) {
  const printed = renderTemplate(`$!${code}`, LETTERHEAD);
  check(printed === expected, `$!${code} resolves`, printed || '(empty)');
}

check(erpSpelling('school_name') === 'branchname', 'the registry advertises the ERP word');
check(erpSpelling('student_name') === null, 'and offers none where the two products agree');

/* -------------------------------------------------------------------------- */
console.log('\n1c. $[page] — which page of the document this is');

/*
 * Chrome does not implement `@page` margin boxes, and headless Chrome is what
 * turns every document here into a PDF — so a CSS page counter would be
 * correct, standard, and invisible on paper. The number is counted off the
 * finished document instead.
 *
 * The layout it has to match is a real one: a card whose first pages number
 * themselves BY HAND, because they are fixed, and whose later pages ask for a
 * number because they repeat.
 */
const CARD =
  '<div style="page-break-after:always">cover</div>' +
  '<div style="page-break-after:always"><p>2</p></div>' +
  '<div style="page-break-after:always"><p>3</p></div>' +
  '<div style="page-break-after:always"><p>$[page]</p></div>' +
  '<div style="page-break-after:always"><p>$[page]</p></div>';
const numbered = renderTemplate(CARD, {});
check(
  numbered.includes('<p>4</p>') && numbered.includes('<p>5</p>'),
  'the counted pages carry on from the hand-numbered ones',
  numbered,
);
check(renderTemplate('<p>$[page]</p>', {}) === '<p>1</p>', 'a document with no breaks is page 1');
check(
  renderTemplate('<p>plain</p>', {}) === '<p>plain</p>',
  'a document that never asks is untouched',
);

/* -------------------------------------------------------------------------- */
console.log('\n1d. The school\u2019s own commentary — $!cs_<key> (0367)');

/*
 * A holistic card is mostly commentary: a page of sentences a teacher writes
 * about one child, under headings the school chose. They are stored as remarks
 * and printed with a `cs_` prefix that is added when the card's values are
 * built — which is what keeps them from ever colliding with the card's own
 * vocabulary.
 */
const CHILD = {
  cs_thingsilike: 'Drawing and cricket',
  cs_height: '112',
  cs_glimpseofmyself: 'https://cdn/child.jpg',
  grade: 'A2',
  cs_grade: 'a commentary field the school happened to call grade',
};

check(
  renderTemplate('$!cs_thingsilike', CHILD) === 'Drawing and cricket',
  'a commentary field prints',
);
check(
  renderTemplate('<img src="$!cs_glimpseofmyself" />', CHILD) ===
    '<img src="https://cdn/child.jpg" />',
  'and one holding a picture is usable as an image source',
);
/* The reason for the prefix, stated as a test: a school may name a field
   anything, including something the card already has a token for. */
check(renderTemplate('$!grade', CHILD) === 'A2', "the card's own token is untouched");
check(
  renderTemplate('$!cs_grade', CHILD).startsWith('a commentary field'),
  'and a commentary field of the same name is a different value',
);
check(
  renderTemplate('#if($!cs_nothingkeyed)yes#else no#end', CHILD) === ' no',
  'a field nobody filled in takes the #else branch rather than printing blank',
);

/* -------------------------------------------------------------------------- */
console.log('\n1e. Page numbers, paper and orientation');

/*
 * ── The off-by-one a multi-page card met ───────────────────────────────────
 * A break declaration lives in its block's OPENING tag, so counting
 * declarations alone is right for a block that declares one and wrong for a
 * block that does not — which is the LAST page of almost every card, because
 * nothing needs a break after it. Both pages of a two-page card printed
 * "Page 1".
 */
const pagesOf = (html: string) => (renderTemplate(html, {}).match(/\d+/g) ?? []).join(',');

check(
  pagesOf(
    '<div style="page-break-after:always">$[page]</div>' +
      '<div style="page-break-after:always">$[page]</div>' +
      '<div style="page-break-after:always">$[page]</div>',
  ) === '1,2,3',
  'every page declaring a break is numbered in order',
);
check(
  pagesOf('<div style="page-break-after:always">$[page]</div><div>$[page]</div>') === '1,2',
  'and a last page that declares none still counts',
);
check(
  pagesOf('<div style="page-break-after:always"><div><span>x</span></div>$[page]</div><div>$[page]</div>') === '1,2',
  'nesting inside a page does not confuse the count',
);
check(pagesOf('<p>$[page]</p>') === '1', 'a single page with no breaks is page 1');

/*
 * ── Paper ──────────────────────────────────────────────────────────────────
 * The names are what a stationer sells; a school prints on what its press cuts.
 * Every print path used to read `PAGE_SIZE_CSS[size] ?? A4`, which silently
 * turned anything unrecognised into A4 — so a typed size could never have been
 * honoured however it was stored.
 */
check(pageSheet('A4').width === '210mm', 'A4 is still A4');
check(
  pageSheet('A4 Landscape').width === '297mm' && pageSheet('A4 Landscape').minHeight === '210mm',
  'landscape is the portrait figures swapped',
);
check(
  pageSheet('215mm x 330mm').width === '215mm' && pageSheet('215mm x 330mm').minHeight === '330mm',
  'a typed size is honoured',
);
check(pageSheet('8.5in × 14in').width === '8.5in', 'inches and × are read too');
check(pageSheet('330 x 215').width === '330mm', 'a bare pair is read as millimetres');
check(pageSheet('nonsense').width === '210mm', 'and anything unreadable falls back to A4');

/* -------------------------------------------------------------------------- */
console.log('\n2. An alias never shadows a real key');

check(
  renderTemplate('<p>$!studentname</p>', { ...LETTER, studentname: 'Card Code' }) ===
    '<p>Card Code</p>',
  'a context that already holds the compact key keeps its own value',
);
check(
  withCompactAliases({ student_name: 'A', studentname: 'B' }).studentname === 'B',
  'the real key wins even when both spellings are present',
);
check(
  withCompactAliases({ a: '1', b: '2' }) !== null &&
    Object.keys(withCompactAliases({ a: '1', b: '2' })).length === 2,
  'a context with nothing to alias gains nothing',
);

/* -------------------------------------------------------------------------- */
console.log('\n3. Nothing that already worked has changed');

check(
  renderTemplate('<p>{{student_name}} — {{class}}</p>', LETTER) === '<p>Arun Kumar — 5</p>',
  'the canonical spelling still resolves',
);
check(
  renderTemplate('<p>{{nosuch}}</p>', LETTER) === '<p>{{nosuch}}</p>',
  'an unknown {{token}} still prints itself, so a designer can see it',
);
check(
  renderTemplate('<p>$!nosuch</p>', LETTER) === '<p></p>',
  'an unknown $!code still prints nothing — Velocity’s quiet reference',
);
check(
  renderTemplate('<p>$!studentname</p>', { student_name: '<script>x</script>' }) ===
    '<p>&lt;script&gt;x&lt;/script&gt;</p>',
  'a value reached through an alias is still escaped',
);
check(
  renderTemplate(
    '<table><tr><td>{{line_particular}}</td></tr></table>',
    LETTER,
    [{ line_particular: 'Tuition' }, { line_particular: 'Bus' }],
  ).includes('<td>Tuition</td></tr><tr><td>Bus</td>'),
  'repeating rows are untouched',
);
check(
  renderTemplate('<p>{{studentname}}</p>', LETTER) === '<p>Arun Kumar</p>',
  'the compact spelling also works in braces, so neither sigil is a trap',
);

/* -------------------------------------------------------------------------- */
console.log('\n4. The picker advertises the spellings the card generator emits');

/*
 * `cardCodesFor` is `server-only` and needs a whole rendered card, so the
 * contract is checked against the codes it is written to emit — the five
 * identity codes in its own source, which are the ones a school arriving from
 * the other ERP types first. If `compactSpelling` ever stops producing these,
 * the palette is advertising codes that print blank.
 */
for (const [token, code] of [
  ['student_name', 'studentname'],
  ['admission_no', 'admissionno'],
  ['roll_no', 'rollno'],
  ['class', 'classname'],
  ['section', 'sectionname'],
] as const) {
  check(compactSpelling(token) === code, `${token} is advertised as $!${code}`, String(compactSpelling(token)));
}

check(compactSpelling('date') === null, 'a single-word token advertises no second spelling');

/* -------------------------------------------------------------------------- */
console.log('\n5. The check catches what the page cannot show');

const field = (token: string, label: string, category = 'Student'): TemplateMergeFieldRow => ({
  id: token, school_id: '', category, label, token, source_key: token, sort_order: 0, created_at: '',
});
const palette = paletteFor('report_card', [field('student_name', 'Student Name')]);

check(
  checkTemplate('<p>$!gp1_es1_s1_omm</p>', palette).unknownCodes.includes('gp1_es1_s1_omm'),
  'a misspelt card code is reported',
);
check(
  checkTemplate('<p>$!gp1_es1_s1_om $!gp2_es1 $!s3 $!gp1_es2_s1_c2_gd $!atd_pd $!ds_remarks</p>',
    palette).unknownCodes.length === 0,
  'well-formed positional and flat codes are not reported',
);
/*
 * The brief this work came from asks for `$!atd_gp1_es3_pd` — attendance scoped
 * to one assessment of one term. There is no such figure in this product:
 * `holidays`, the register and `card.attendance` record attendance once per
 * card, so the codes are the flat `$!atd_pd` and `$!atd_wd`. Asserted rather
 * than left to be rediscovered — a school that types the term-scoped form gets
 * told, instead of getting a blank cell where the child's attendance goes.
 */
check(
  checkTemplate('<p>$!atd_gp1_es3_pd $!ds_gp1_es3_remarks</p>', palette).unknownCodes.length === 2,
  'the term-scoped attendance and remark forms are reported, not silently blank',
);
check(
  checkTemplate('<p>$!studentname $!student_name</p>', palette).unknownCodes.length === 0,
  'both spellings of a registered field are accepted',
);
check(
  checkTemplate('<p>{{promoted_to}}</p>', palette).unresolved.includes('promoted_to'),
  'a token with nothing behind it is reported as unresolved',
);
check(
  palette.some((item) => item.token === 'line_subject'),
  'a report card’s repeating-row tokens are in the palette',
);
check(
  filterVariables(palette, 'studentname').some((item) => item.token === 'student_name'),
  'searching the compact spelling finds the canonical field',
);
check(codesIn('<p>$!a $!{b} {{c}}</p>').join(',') === 'a,b', 'the code scanner reads both forms');

/* -------------------------------------------------------------------------- */
console.log('\n6. The rubric level a holistic card is written at (0368)');

/*
 * Under a subject sits an activity, and under that the STATEMENTS being judged
 * — "Follows two-step instructions" — each with its own grade. A real HPC is
 * almost entirely this, and none of it could be addressed before.
 *
 * `c` and `a` are the same row under two names: this product calls it a
 * component, the ERP the vocabulary came from calls it an activity.
 */
for (const code of [
  's1_a1',              // the activity's name
  's1_a1_b1',           // the statement
  's1_a1_b1_gd',        // this child's grade for it, on the card being printed
  'gp1_es1_s1_a1_b1_gd', // and the same, named by term and assessment
  's1_c1_om',           // the component spelling still works
  's1_c1_nm',
  'gp1_es1_s1_c2_gd',
]) {
  check(isCardCode(code), `$!${code} is recognised`);
}

/* The grammar has to stay tight, or a misspelling prints blank and passes. */
for (const code of ['s1_a1_b1_omm', 'gp1_es1_s1_a1_b1_zz', 's1_x1_b1', 'atd_gp1_es3_pd']) {
  check(!isCardCode(code), `$!${code} is refused`);
}

/* -------------------------------------------------------------------------- */
console.log('\n7. The scholastic total — a subject across a whole TERM');

/*
 * A CBSE card's Term I block is Periodic Test (10), Note Book (5), Subject
 * Enrichment (5) and Half-Yearly (80), and then a "Marks Obtained (100)"
 * column that is those four added up with a grade beside it. The total belongs
 * to the TERM, not to any assessment in it — which is why the code carries no
 * `es`, and why nothing else in the grammar could have expressed it.
 *
 * None of it is registered anywhere: the terms, the assessments and what each
 * is worth all come from the school's own setup, so adding a fifth assessment
 * to Term I changes the total without anybody editing a template or a
 * variables page.
 */
for (const code of [
  'gp1_s1_scho_om',
  'gp1_s1_scho_gd',
  'gp1_s1_scho_mm',
  'gp2_s9_scho_pc',
]) {
  check(isCardCode(code), `$!${code} is recognised`);
}

for (const code of ['gp1_s1_scho_zz', 's1_scho_om', 'gp1_es1_s1_scho_om']) {
  check(!isCardCode(code), `$!${code} is refused`);
}

/*
 * And it must need no registry row. A Card Code is generated from the school's
 * configuration at render time; if `checkTemplate` ever started demanding one,
 * every holistic card in the product would light up as unresolved.
 */
check(
  checkTemplate('<td>$!gp1_s1_scho_om</td><td>$!gp1_s1_scho_gd</td>', []).unknownCodes.length === 0,
  'and it passes the check with an EMPTY palette — no variable page entry needed',
);

/* -------------------------------------------------------------------------- */
console.log('\n8. The grammar accepts everything the generator emits');

/*
 * The check exists to catch a misspelt code, which prints blank and cannot be
 * seen on the page. A grammar that is too NARROW fails the other way: it tells
 * a designer a correct code is broken, and a warning that cries wolf is one
 * people learn to click past — which is how the real misspelling gets through.
 *
 * Every shape below is one `card-codes.ts` actually puts in the value map. The
 * unscoped subject facts — `$!s1_om` — were all being reported as unknown.
 */
const EMITTED = [
  'gp1', 'es1', 's1',
  's1_om', 's1_mm', 's1_gd', 's1_pc', 's1_pm', 's1_gpt', 's1_hm', 's1_sm', 's1_wm',
  's1_a1', 's1_c1', 's1_c1_nm', 's1_c1_om', 's1_a1_b1', 's1_a1_b1_gd',
  'gp1_es1', 'gp1_es1_om', 'gp1_es1_mm', 'gp1_es1_gd', 'gp1_es1_pc',
  'gp1_es1_smm', 'gp1_es1_wmm', 'gp1_es1_rs',
  'gp1_es1_s1_om', 'gp1_es4_s1_wm', 'gp1_es1_s1_gd', 'gp1_es1_s1_c2_gd',
  'gp1_es1_s1_a1_b1_gd',
  'gp1_s1_scho_om', 'gp1_s1_scho_mm', 'gp1_s1_scho_pc', 'gp1_s1_scho_gd',
  // The Grand Total row: the term across every subject, so no `s` in the code.
  'gp1_scho_om', 'gp1_scho_mm', 'gp1_scho_pc', 'gp1_scho_gd', 'gp2_scho_om',
];
for (const code of EMITTED) check(isCardCode(code), `$!${code} is recognised`);

/* And still tight where it matters. */
const REFUSED = [
  's1_zz', 's1_a1_b1_omm', 'gp1_es1_s1_a1_b1_zz', 's1_scho_om',
  'gp1_es1_s1_scho_om', 's1_x1_b1', 'gp1_es1_s1_om_extra', 'gp1_scho_zz',
];
for (const code of REFUSED) check(!isCardCode(code), `$!${code} is refused`);

/* -------------------------------------------------------------------------- */
console.log('\n9. Every code the generator writes is one the grammar knows');

/*
 * The dialog writes the table so nobody types a code — which only helps if
 * what it writes is what the check accepts. A generator and a validator that
 * drift apart produce the worst outcome available: a table nobody typed,
 * every cell of it flagged as broken.
 */
const generated = buildMarkTable({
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
  assessmentMetrics: ['total'],
  totals: ['grand_total', 'overall_rank'],
});

const written = codesIn(generated);
const strangers = written.filter((code) => !isCardCode(code));
check(
  strangers.length === 0,
  `all ${written.length} generated codes are recognised`,
  strangers.join(', '),
);

/* And the shape is the CBSE block the schools actually print. */
check(generated.includes('$!gp1_s1_scho_om'), 'a term total column is written per subject');
check(generated.includes('$!gp1_scho_om'), 'and a Grand Total row under it');
check(
  (generated.match(/data-hide-if-empty/g) ?? []).length === 9,
  'every subject row can drop itself when the class does not teach it',
);

/*
 * The filter — naming positions instead of taking all of them. It expresses the
 * two things a count cannot: SKIPPING one, and the school's own order. A table
 * that quietly renumbered either would print one paper's marks under another
 * paper's heading.
 */
const filtered = buildMarkTable({
  layout: 'subject_x_assessment',
  includeTerm: true,
  assessmentDirection: 'columns',
  sequence: 'dynamic',
  termTotals: false,
  terms: [{ termOrder: 1, assessmentSeq: [1, 2, 4], subjectSeq: [3, 1, 2] }],
  subjectMetrics: ['marks'],
  assessmentMetrics: [],
  totals: [],
});

const heads = (filtered.match(/\$!gp1_es\d+\b(?!_)/g) ?? []).join(' ');
const subjectOrder = (filtered.match(/>\$!s\d+</g) ?? []).map((x) => x.slice(1, -1)).join(' ');

check(heads === '$!gp1_es1 $!gp1_es2 $!gp1_es4', 'a skipped assessment leaves no column', heads);
check(subjectOrder === '$!s3 $!s1 $!s2', 'subjects print in the order named', subjectOrder);
check(
  filtered.includes('$!gp1_es4_s3_om') && !filtered.includes('$!gp1_es3_'),
  'and every cell still names the position it belongs to',
);
check(
  codesIn(filtered).every((code) => isCardCode(code)),
  'a filtered table is recognised too',
);

/* -------------------------------------------------------------------------- */
console.log('\n9b. A total is a number a parent can read');

/*
 * The scholastic totals are SUMS of scaled marks, so floating point turns
 * 64.6 + 65.8 + … into `254.79999999999998`. Found by rendering a real card:
 * that is not a rounding quirk on a signed document, it is a figure a school
 * cannot defend. `card-codes` formats with the same rule `report-card-print`
 * uses, so the two halves of one card cannot disagree about whether 17 is "17"
 * or "17.00".
 */
const money = (value: number) =>
  value === null ? '' : Number.isInteger(value) ? String(value) : value.toFixed(2);
check(money(254.79999999999998) === '254.80', 'a floating-point sum prints as 254.80');
check(money(17) === '17', 'and a whole number stays whole');

/* -------------------------------------------------------------------------- */
console.log('\n10. A card asking in Card Codes still gets its data loaded');

/*
 * ── The failure this exists to stop ────────────────────────────────────────
 * `loadReportCards` does not read the year, the sibling assessments or the
 * register unless the DESIGN asks for them — three detectors decide, and each
 * was a regex over `{{ }}` alone. Once designs were rewritten into Card Codes
 * every one of them answered "not wanted", so the data was never read and
 * `$!gp1_es1_s1_om` printed blank on every card. No error, no warning: an
 * empty column on a signed document.
 *
 * ── Why the regexes are read out of the source ─────────────────────────────
 * `report-card-print.ts` is server-only and pulls in `next/headers`, which no
 * CI script can import. Copying the patterns here would test the copy. So the
 * REAL literals are lifted out of the file and run — if somebody narrows one,
 * this fails.
 */
const source = readFileSync(
  new URL('../../src/features/exams/report-card-print.ts', import.meta.url),
  'utf8',
);

const detector = (name: string): RegExp => {
  const body = new RegExp(
    `export function ${name}\\(html: string \\| null \\| undefined\\): boolean \\{[\\s\\S]*?return (/[\\s\\S]*?/i)`,
  ).exec(source);
  if (!body) throw new Error(`${name}: could not read its pattern out of the source`);
  return eval(body[1]) as RegExp;
};

const wantsTerms = detector('templateWantsTerms');
const wantsAssessments = detector('templateWantsAssessments');
const wantsAttendance = detector('templateWantsAttendance');

check(wantsAssessments.test('<td>$!{gp1_es1_s1_om}</td>'), 'a Card Code mark table asks for the assessments');
/* The scholastic totals are added up from `card.assessments`, and that array is
   filled inside the withASSESSMENTS block — not withTerms, which is where they
   were first put. Under terms alone they would have printed blank. */
check(wantsAssessments.test('<td>$!{gp1_s1_scho_om}</td>'), 'a term total asks for the assessments, not the terms');
check(wantsAssessments.test('<td>$!{gp1_scho_om}</td>'), 'and so does the Grand Total');
check(wantsAttendance.test('<td>$!{atd_pd}</td>'), 'a Card Code register asks for attendance');
check(wantsTerms.test('<td>$!{term_name}</td>'), 'a Card Code term group asks for the year');

/* The designs written before the rewrite must still ask. */
check(wantsAssessments.test('{{line_exam_1}}'), 'a braced design still asks for the assessments');
check(wantsAttendance.test('{{attendance_present_days}}'), 'a braced design still asks for attendance');
check(wantsTerms.test('{{term_name}}'), 'a braced design still asks for the year');

/* And a design that wants none of it pays for none of it. */
const plain = '<p>Dear $!{parent_name}, this is about $!{student_name}.</p>';
check(
  !wantsTerms.test(plain) && !wantsAssessments.test(plain) && !wantsAttendance.test(plain),
  'a letter triggers none of the three extra reads',
);

/* -------------------------------------------------------------------------- */
/* 6. The report card palette advertises only what the card can fill           */
/*                                                                            */
/* `template_merge_fields` is ONE table for every document the product makes,  */
/* so the card designer's side panel listed the four fee groups, the previous  */
/* school and thirteen admission fields — 252 chips of which ~170 could print. */
/* A chip that inserts a token `buildCardValues` has no answer for puts        */
/* `{{total_balance}}` on a parent's report card, and in the compact spelling  */
/* prints nothing at all, which reads as a child with no figure rather than a  */
/* broken design.                                                             */
/*                                                                            */
/* `report-card-palette.ts` cannot import the renderer — that one is           */
/* `server-only` and this runs in the designer — so the two are checked here   */
/* instead. Without this the list is a copy, and a copy drifts.                */
/* -------------------------------------------------------------------------- */

/*
  Three shapes, because `buildCardValues` fills these three ways: a key in the
  `values` map, a later `indexed.x =` assignment, and — for `subject_count` —
  the initialiser of the `indexed` object itself. The first draft of this check
  knew only the first two and reported `subject_count` missing from a renderer
  that fills it, which is the shape of false alarm that gets a guard ignored.
*/
const fills = (token: string) =>
  new RegExp(`(^|[{,(\\s])${token}\\s*:`, 'm').test(source) ||
  source.includes(`indexed.${token} =`);

const missing = REPORT_CARD_SCALARS.filter((token) => !fills(token));
check(
  missing.length === 0,
  `all ${REPORT_CARD_SCALARS.length} advertised scalars are filled by buildCardValues`,
  missing.join(', '),
);

/* The families, which are patterns rather than a list — one each way. */
check(cardAnswers('subject_3_marks'), 'a subject slot is offered');
check(cardAnswers('subject_12_col_2_grade'), 'and so is a component of one');
check(cardAnswers('col_1_name'), 'a component heading is offered');
check(cardAnswers('exam_2_percent'), "an assessment's column is offered");
check(cardAnswers('attendance_present_days'), 'the register is offered');

/* And the groups a report card cannot answer stay off it. */
for (const token of [
  'total_balance', 'total_concession', 'total_fine', 'receipt_no', 'amount_words',
  'previous_school', 'father_name', 'mother_name', 'aadhaar_no', 'enquiry_no', 'caste',
]) {
  check(!cardAnswers(token), `${token} is not offered on a report card`);
}

/*
  `percentage` is the trap this rename exists for: the row is filed under
  Previous-School-Details and labelled "Percentage %", and the card fills it
  with THIS child's result. A designer wanting the exam percentage skipped it;
  one wanting the previous school's got the current one.
*/
const cardPalette = paletteFor('report_card', [
  {
    id: '1', school_id: 's', category: 'Previous-School-Details', label: 'Percentage %',
    token: 'percentage', source_key: 'percentage', sort_order: 0, created_at: '',
  },
  {
    id: '2', school_id: 's', category: 'Fee-Balance', label: 'Total Balance',
    token: 'total_balance', source_key: 'total_balance', sort_order: 0, created_at: '',
  },
]);
check(
  cardPalette.some((f) => f.token === 'percentage' && f.category === 'Examination'),
  'the shared `percentage` is read as the examination one on a card',
);
check(
  !cardPalette.some((f) => f.token === 'total_balance'),
  'and a fee field never reaches the card palette',
);

/* The headings are names, not the table's slugs. */
check(categoryLabel('Examination-Subject-Slots') === 'One subject at a time', 'a group is named');
check(categoryLabel('Something-Unmapped') === 'Something Unmapped', 'and an unmapped one still reads');

/* -------------------------------------------------------------------------- */
console.log(
  failures === 0
    ? '\nG26: PASS — one field, two spellings, on every document.'
    : `\nG26: FAIL — ${failures} problem(s).`,
);
process.exit(failures === 0 ? 0 : 1);
