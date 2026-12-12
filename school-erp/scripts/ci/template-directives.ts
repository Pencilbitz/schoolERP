/**
 * G27 — the Velocity directives, and the promise that nothing is dropped.
 *
 * ── What this protects ──────────────────────────────────────────────────────
 * `merge.ts` rejected block markers for the repeating row, and the reason was
 * specific: CKEditor moves cells around, so an opener and its closer drift
 * apart, and "a template that renders correctly on Tuesday and drops half a
 * receipt on Wednesday is worse than one that never repeated at all."
 *
 * `#if` and `#foreach` are block markers. They are allowed here only because
 * they answer that objection rather than reopen it — and the answer is a
 * behaviour, not an argument, so it is tested:
 *
 *   1. Markers that do not balance leave the document EXACTLY as written. It
 *      prints in full with the directives visible. Nothing is ever truncated.
 *   2. `checkDirectives` names the missing marker, in the editor and on save.
 *   3. A template with no directives renders byte-for-byte as it did before
 *      this pass existed.
 *   4. Conditions survive the SANITISER, which escapes `>` and `&&` into
 *      entities before the renderer ever sees them.
 *   5. Values injected by a directive are escaped exactly as `renderTemplate`
 *      escapes them, so a `#foreach` is not a way around the XSS rules.
 *   6. The caps hold: nesting depth and iteration count.
 *
 *   node --experimental-strip-types --import ./scripts/ci/alias-register.mjs \
 *     scripts/ci/template-directives.ts
 */
import { checkDirectives, renderDirectives } from '@/features/templates/directives';
import { renderTemplate } from '@/features/templates/merge';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';

let failures = 0;
function check(ok: boolean, what: string, detail = '') {
  if (ok) {
    console.log(`  ok   ${what}`);
    return;
  }
  failures += 1;
  console.log(`  FAIL ${what}${detail ? ` — ${detail}` : ''}`);
}

const VALUES = {
  student_name: 'Arun Kumar',
  blood_group: '',
  exam_percentage: '84.57%',
  section: 'A',
  atd_ad: '0',
};
const GROUPS = {
  line: [
    { line_no: '1', line_particular: 'Tuition', line_amount: '5000' },
    { line_no: '2', line_particular: 'Bus', line_amount: '1200' },
  ],
};
const render = (html: string) => renderDirectives(html, VALUES, GROUPS);

/* -------------------------------------------------------------------------- */
console.log('1. Nothing is ever dropped');

for (const [what, html] of [
  ['an #if never closed', '<p>Dear parent,</p><p>#if($!student_name)Name</p>'],
  ['an #end with nothing open', '<p>Dear parent,</p><p>#end</p>'],
  ['a #foreach never closed', '<p>Dear parent,</p>#foreach($l in $line)<p>x</p>'],
  ['an unreadable condition', '<p>Dear parent,</p>#if($x ~~ 3)a#end'],
] as const) {
  const printed = render(html);
  check(printed === html, `${what}: the document is returned exactly as written`, printed);
  check(printed.includes('Dear parent'), `${what}: the rest of the letter still prints`);
}

check(
  checkDirectives('#if($x)a').length === 1,
  'checkDirectives names an #if that was never closed',
);
check(
  checkDirectives('#if($x)a#end#end')[0]?.includes('#end has no'),
  'checkDirectives names a stray #end',
);
check(
  checkDirectives('#foreach($a $b)x#end')[0]?.includes('expected'),
  'checkDirectives explains a malformed #foreach',
);
check(checkDirectives('#if($x)a#else b#end').length === 0, 'a balanced design reports nothing');
check(checkDirectives('<p>Room #5 and #ending</p>').length === 0, 'prose with a # is not a directive');

/* -------------------------------------------------------------------------- */
console.log('\n2. A design with no directives is untouched');

const plain =
  '<table><tr><td>{{line_particular}}</td></tr><tr><td>Total {{fee_amount}}</td></tr></table>' +
  '<p>Dear {{parent_name}}, this is about {{student_name}} — #5 in the register.</p>';
check(
  renderDirectives(plain, VALUES, GROUPS) === plain,
  'renderDirectives returns it byte-for-byte',
);
check(
  renderTemplate(plain, { fee_amount: '9', parent_name: 'R', student_name: 'A' }, [
    { line_particular: 'Tuition' },
  ]).includes('<td>Tuition</td>'),
  'the row rule still expands through the full renderer',
);

/* -------------------------------------------------------------------------- */
console.log('\n3. Conditions survive the sanitiser');

/*
 * `sanitize-html` escapes text, so `#if($pc > 90 && $x < 5)` is STORED as
 * `&gt;` and `&amp;&amp;`. Every comparison in the product depends on the
 * decode in `scan`, and the failure without it is silent: the parse throws,
 * the whole pass gives up, and the design prints its directives as text.
 */
const sanitised = (html: string) => renderDirectives(sanitizeTemplateHtml(html), VALUES, GROUPS);

check(sanitised('<p>#if($exam_percentage > 90)A#else B#end</p>') === '<p> B</p>', 'a > comparison');
check(sanitised('<p>#if($exam_percentage < 90)under#end</p>') === '<p>under</p>', 'a < comparison');
check(
  sanitised('<p>#if($!student_name && $exam_percentage > 80)both#end</p>') === '<p>both</p>',
  'an && between two conditions',
);
check(
  sanitised('<p>#if($section == "A")yes#end</p>') === '<p>yes</p>',
  'a string comparison',
);

/* -------------------------------------------------------------------------- */
console.log('\n4. Truth is defined the way the rest of the engine defines it');

check(render('#if($!blood_group)x#end') === '', 'an empty value is false');
check(render('#if($!student_name)x#end') === 'x', 'a value is true');
check(render('#if(!$!blood_group)x#end') === 'x', 'negation');
/*
 * `"0"` is TRUE — a child with nought days absent HAS an attendance figure.
 * The same rule `data-hide-if-empty` has always used. The other question is
 * `> 0`, and both are asserted so neither can drift.
 */
check(render('#if($!atd_ad)x#end') === 'x', 'nought is a figure, so it is true');
check(render('#if($!atd_ad > 0)x#end') === '', 'and > 0 still says it is not above zero');
check(render('#if($nothing)x#else y#end') === ' y', '#else fires when the condition is false');
check(render('#if($nothing)x#{else}y#{end}') === 'y', 'the braced #{else} form is understood');
check(
  render('#if($exam_percentage > 90)A#elseif($exam_percentage > 80)B#else C#end') === 'B',
  '#elseif picks the first branch that holds',
);
check(render('#set($g = "A")#if($g == "A")set#end') === 'set', '#set defines a value');

/*
 * The values in this context are FORMATTED — `"84.57%"`, `"6,500.00"`. Before
 * this was handled, every ordering comparison against one of them was false,
 * so a card banding on `#if($!exam_percentage > 50)` printed the fail branch
 * for a child who scored 84.57. Found by rendering one in the running app,
 * which is why the whole section exists.
 */
check(render('#if($!exam_percentage > 50)pass#else fail#end') === 'pass', 'a percentage compares as a number');
check(render('#if($!exam_percentage < 90)under#end') === 'under', 'and in the other direction');
check(
  renderDirectives('#if($amount > 1000)big#end', { amount: '6,500.00' }, {}) === 'big',
  'a grouped money amount compares as a number',
);
check(
  renderDirectives('#if($amount >= 1200)ok#end', { amount: '₹1,200.50' }, {}) === 'ok',
  'a currency symbol does not stop it',
);
check(
  renderDirectives('#if($grade > 5)x#end', { grade: 'A' }, {}) === '',
  'something that is not a number is still not comparable',
);
check(
  renderDirectives('#if($grade == "A")x#end', { grade: 'A' }, {}) === 'x',
  'equality is still an exact string match',
);

/* -------------------------------------------------------------------------- */
console.log('\n5. #foreach, and the escaping it cannot get around');

check(
  render('#foreach($l in $line)[$velocityCount:$l.particular=$l.amount]#end') ===
    '[1:Tuition=5000][2:Bus=1200]',
  'a row is written once per line, with $velocityCount 1-based',
);
check(render('a#foreach($l in $nothing)X#end b') === 'a b', 'a group with no rows emits nothing once');
check(
  render('#foreach($l in $line)#if($l.amount > 2000)$l.particular#end#end') === 'Tuition',
  'an #if inside a #foreach reads that row',
);
check(
  renderDirectives('#foreach($l in $line)$l.particular#end', VALUES, {
    line: [{ line_particular: '<img src=x onerror=alert(1)>' }],
  }) === '&lt;img src=x onerror=alert(1)&gt;',
  'a value injected by #foreach is escaped, so this is not a way past the sanitiser',
);
check(
  renderDirectives('#foreach($l in $line)$l.particular#end', VALUES, {
    line: [{ line_particular: '{{student_name}}' }],
  }).includes('&#123;'),
  'and its braces are escaped, so it cannot be substituted a second time',
);

/* -------------------------------------------------------------------------- */
console.log('\n6. The caps hold');

const deep = `${'#if($!student_name)'.repeat(12)}x${'#end'.repeat(12)}`;
check(render(deep) === deep, 'a design nested past the depth cap is returned untouched');
check(
  checkDirectives(deep).some((problem) => problem.includes('nested')),
  'and the check says so',
);

const many = { line: Array.from({ length: 1200 }, (_, i) => ({ line_no: String(i) })) };
const loop = '#foreach($l in $line)$l.no#end';
check(renderDirectives(loop, VALUES, many) === loop, 'a #foreach past the iteration cap is refused');

/* -------------------------------------------------------------------------- */
console.log('\n7. An emptied paragraph goes; a deliberate blank line stays');

check(
  sanitised('<p>#if($!blood_group)Blood group: $!blood_group#end</p><p>after</p>') ===
    '<p>after</p>',
  'a paragraph a condition emptied is removed',
);
check(
  sanitised('<p>#if($!student_name)Name#end</p>') === '<p>Name</p>',
  'a paragraph with something left in it is kept',
);
check(
  sanitised('<p>&nbsp;</p><p>after</p>').startsWith('<p>'),
  'a deliberate &nbsp; blank line survives',
);

/* -------------------------------------------------------------------------- */
console.log('\n8. What a real holistic card needs');

/*
 * Taken from a school's own HPC, brought across from the ERP this vocabulary
 * comes from. Every construct here FAILED when it was first run against the
 * real thing, and each failed the same way: by making the whole pass give up,
 * so one unreadable line at the top printed every `#if` in two thousand lines
 * of card as raw text.
 */
const hpc = {
  nextprintpath: 'https://cdn.school.in/',
  s1: 'English',
  s1_a1: 'Listening',
  s1_a1_b1: 'Follows instructions',
  gp1_es1_s1_a1_b1_gd: 'A',
};

check(
  renderTemplate('#set($logo = "$!nextprintpath"+"images/cbse-logo.png")<img src="$!logo">', hpc) ===
    '<img src="https://cdn.school.in/images/cbse-logo.png">',
  'a #set concatenating an interpolated string builds a usable URL',
);
check(
  renderTemplate("#set($x = '$!nextprintpath')$!x", hpc) === '$!nextprintpath',
  'a single-quoted string stays literal, as Velocity defines it',
);
check(renderTemplate('#set($t = 40 + 48)$!t', {}) === '88', 'two numbers add rather than join');
check(renderTemplate('#set($t = "a" + "b")$!t', {}) === 'ab', 'two strings join');
check(checkDirectives('#set($x = "a" + "b")').length === 0, 'and the checker agrees it is readable');
/* The checker used to pass this while the renderer threw on it — a check that
   said "fine" about the one line that broke the page. */
check(checkDirectives('#set($x = )').length === 1, 'a #set whose value cannot be read IS reported');

/*
 * The row-hiding idiom these cards are built on: the directive writes the word
 * `hide` into a class attribute and the card's own stylesheet carries
 * `.hide{display:none}`. It needs `#if` to work INSIDE an attribute value.
 */
const rubricRows = renderTemplate(
  '<table><tbody>' +
    '<tr class="row5 #if(!$s1_a1_b1)hide#end"><td>$!s1_a1_b1</td><td>$!gp1_es1_s1_a1_b1_gd</td></tr>' +
    '<tr class="row6 #if(!$s1_a1_b2)hide#end"><td>$!s1_a1_b2</td></tr>' +
    '</tbody></table>',
  hpc,
);
check(rubricRows.includes('<tr class="row5 ">'), 'a rubric with data keeps its row unhidden');
check(rubricRows.includes('<tr class="row6 hide">'), 'a rubric with none gets the hide class');
check(
  rubricRows.includes('Follows instructions') && rubricRows.includes('>A<'),
  'and its data prints',
);
check(!rubricRows.includes('#if'), 'no directive is left visible on the page');

/* -------------------------------------------------------------------------- */
console.log(
  failures === 0
    ? '\nG27: PASS — directives resolve, and a broken one prints rather than truncates.'
    : `\nG27: FAIL — ${failures} problem(s).`,
);
process.exit(failures === 0 ? 0 : 1);
