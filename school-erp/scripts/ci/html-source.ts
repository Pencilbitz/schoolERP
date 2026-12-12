/**
 * G-SRC — the markup view paints the document it is showing, exactly once.
 *
 * The source editor is a transparent `<textarea>` lying on top of a painted
 * copy of the same text. Nothing about that is checkable by eye: if the painter
 * drops one character, doubles one, or reorders two, the colours slide off the
 * words further and further down the file, and the caret stops landing where the
 * pointer is. On a four-hundred-line report card the first person to notice is a
 * school, half way through a term.
 *
 * So the tiling invariant is asserted here, over the markup this product
 * actually produces — stylesheets, merge tokens inside attribute values,
 * directives, comments, a half-typed tag — rather than over a tidy sample.
 *
 * The other three rules under test:
 *
 *   1. THE STYLESHEET COMES OUT AND GOES BACK. CKEditor has no model for
 *      `<style>`, so every template carrying one lost the whole sheet the moment
 *      somebody typed in the Design view. `splitTemplateChrome` is what stands
 *      between a report card and that, and its round trip has to be exact.
 *   2. THE CARET SURVIVES THE CROSSING. A position taken from the page has to
 *      come back as the same position in the markup, and a position taken in the
 *      middle of a tag has to be moved somewhere the page can hold it.
 *   3. FORMATTING MOVES NOTHING THAT PRINTS. `formatTemplateHtml` may add
 *      whitespace where HTML ignores it and may do nothing else — no reordered
 *      attributes, no touched text, and not one character changed inside a
 *      `<style>` or a `<pre>`.
 *
 *   npm run ci:htmlsource
 */
import {
  CARET_MARK,
  formatTemplateHtml,
  joinTemplateChrome,
  markCaret,
  scanHtml,
  snapCaretToText,
  splitTemplateChrome,
  unmarkCaret,
  caretPosition,
  findMatches,
  indentSelection,
  outdentSelection,
  toggleComment,
} from '@/features/templates/html-source';

let failures = 0;

function check(name: string, ok: boolean) {
  console.log(`  ${ok ? '✓' : '✗'} ${name}`);
  if (!ok) failures += 1;
}

/** Every character painted once, in order, with nothing invented. */
function tiles(source: string): boolean {
  const spans = scanHtml(source);
  let at = 0;
  for (const span of spans) {
    if (span.start !== at) return false;
    if (span.end <= span.start) return false;
    at = span.end;
  }
  return at === source.length;
}

/* The markup this product really writes. Each of these has broken a scanner. */
const SAMPLES: [string, string][] = [
  ['an empty document', ''],
  ['plain prose', 'Dear parent,'],
  ['a tag with attributes', '<td style="width:35%" class="k">Name</td>'],
  ['a merge token in text', '<p>Dear $!{father_name},</p>'],
  ['a merge token inside an attribute', '<hr width="{{line_bar}}%" size="6" />'],
  ['both spellings at once', '<p>{{student_name}} · $!studentname · $!{gp1_es1_s1_om}</p>'],
  ['a directive block', '#if($!rank)<p>Rank $!rank</p>#end'],
  ['a comment', '<!-- the crest goes here --><img src="x.png">'],
  ['an unterminated comment', '<p>x</p><!-- half a thought'],
  ['a half-typed tag', '<div class="hea'],
  ['an unquoted attribute', '<table border=1 cellpadding=6>'],
  ['a bare angle bracket in prose', '<p>marks &gt; 40 &amp; a < b</p>'],
  ['a stylesheet', '<style>.k{width:35%;content:"<td>"}</style><p>x</p>'],
  ['a doctype', '<!doctype html><p>x</p>'],
  ['a self-closing tag', '<br/><img src="a.png" />'],
  ['a data URI', '<img src="data:image/png;base64,iVBORw0KGgo=" alt="">'],
  ['a closing tag with space', '<p>x</p >'],
  ['windows line endings', '<p>a</p>\r\n<p>b</p>'],
];

console.log('\n1. Every character is painted exactly once');
for (const [name, sample] of SAMPLES) check(name, tiles(sample));

/* And over a whole card, assembled from all of the above at once. */
const WHOLE = SAMPLES.map(([, sample]) => sample).join('\n');
check('and over all of them at once', tiles(WHOLE));

console.log('\n2. The stylesheet comes out and goes back');

const card =
  `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins">` +
  `<style>.page{background:url(https://x.test/bg.jpg);height:912px}</style>` +
  `<div class="page"><p>$!{student_name}</p></div>`;

const split = splitTemplateChrome(card);
check('the sheet is lifted out', split.chrome.includes('.page{background'));
check('the font link comes with it', split.chrome.includes('fonts.googleapis.com'));
check('the markup is left behind', split.body.trim() === '<div class="page"><p>$!{student_name}</p></div>');
check('and nothing of the sheet is left in it', !split.body.includes('<style'));
check(
  'putting it back gives the same document',
  joinTemplateChrome(split.chrome, split.body).replace(/\s+/g, '') === card.replace(/\s+/g, ''),
);

const unclosed = splitTemplateChrome('<style>.a{color:red}<p>x</p>');
check(
  'an unterminated sheet is still lifted out, not left to be eaten',
  unclosed.chrome.startsWith('<style>') && !unclosed.body.includes('<style'),
);

const plain = splitTemplateChrome('<p>no sheet here</p>');
check('a document with no sheet is unchanged', plain.chrome === '' && plain.body === '<p>no sheet here</p>');

console.log('\n3. The caret survives the crossing');

const doc = '<p>Dear parent</p>';
for (let at = 0; at <= doc.length; at += 1) {
  const marked = markCaret(doc, at);
  const back = unmarkCaret(marked);
  if (back.html !== doc) {
    check(`offset ${at} round-trips the document`, false);
    break;
  }
}
check('the document is unchanged at every offset', unmarkCaret(markCaret(doc, 7)).html === doc);
check('and the marker is one character', CARET_MARK.length === 1);

/* A caret inside markup has no place on the page, so it moves forward to one. */
const inTag = '<td style="width:35%">Name</td>';
check(
  'a caret inside a tag moves past the tag',
  snapCaretToText(inTag, 12) === inTag.indexOf('>') + 1,
);
check(
  'a caret inside a comment moves past the comment',
  snapCaretToText('<!-- note -->x', 7) === '<!-- note -->'.length,
);
check('a caret already in text stays put', snapCaretToText('<p>Name</p>', 5) === 5);
check(
  'the marker never lands inside a tag',
  !/<[^>]*[^>]*>/.test(markCaret(inTag, 12)),
);

console.log('\n4. Formatting moves nothing that prints');

const ugly =
  '<table><tr><td style="width:35%">Name</td><td>$!{student_name}</td></tr></table>';
const tidy = formatTemplateHtml(ugly);
check('it does lay the document out', tidy.includes('\n'));
check(
  'and changes nothing but whitespace between tags',
  tidy.replace(/>\s+</g, '><').replace(/\s+$/, '') === ugly,
);
check(
  'a cell whose content fits keeps its closing tag on the line',
  /<td style="width:35%">Name<\/td>/.test(tidy),
);

const sheet = '<style>\n.a { content: "  two spaces  " }\n</style>\n<p>x</p>';
check(
  'a stylesheet is copied out character for character',
  formatTemplateHtml(sheet).includes('.a { content: "  two spaces  " }'),
);
check(
  'and so is a <pre>',
  formatTemplateHtml('<div><pre>  a\n   b</pre></div>').includes('<pre>  a\n   b</pre>'),
);
check(
  'inline elements are not broken apart',
  formatTemplateHtml('<p><span>a</span> <span>b</span></p>').includes(
    '<p><span>a</span> <span>b</span></p>',
  ),
);
check(
  'formatting twice changes nothing further',
  formatTemplateHtml(tidy) === tidy,
);

console.log('\n5. The small arithmetic the status bar and the keyboard stand on');

check('line and column are 1-based', caretPosition('ab\ncd', 3).line === 2);
check('column counts from the line start', caretPosition('ab\ncd', 4).column === 2);
check('a caret at the very end is on the last line', caretPosition('ab\ncd', 5).line === 2);

check('find is plain text, not a pattern', findMatches('a.c abc', '.', false).length === 1);
check('find is case-insensitive by default', findMatches('Abc abc', 'abc', false).length === 2);
check('and case-sensitive when asked', findMatches('Abc abc', 'abc', true).length === 1);
check('overlapping matches are counted once', findMatches('aaa', 'aa', false).length === 1);

const indented = indentSelection('<p>a</p>\n<p>b</p>', 0, 12);
check('Tab indents every touched line', indented.value.startsWith('  <p>a</p>\n  <p>b</p>'));
check(
  'Shift+Tab takes it back off',
  outdentSelection(indented.value, indented.selectionStart, indented.selectionEnd).value ===
    '<p>a</p>\n<p>b</p>',
);

const commented = toggleComment('<p>a</p>', 0, 8);
check('Ctrl+/ comments the line out', commented.value === '<!-- <p>a</p> -->');
check(
  'and brings it back',
  toggleComment(commented.value, 0, commented.value.length).value === '<p>a</p>',
);

console.log(
  failures === 0
    ? '\nG-SRC: PASS — the markup view paints what it is showing, and gives it back unchanged.'
    : `\nG-SRC: FAIL — ${failures} check(s) failed.`,
);
process.exit(failures === 0 ? 0 : 1);
