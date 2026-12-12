/**
 * G-CSS — a designed template may carry a stylesheet, and may not escape with it.
 *
 * `<style>` was in `FORBIDDEN_TAGS` until 2026-09-10. Allowing it is the one
 * change in this module that widens an XSS boundary rather than narrowing it, so
 * the rules it now stands on are asserted here rather than left to a comment.
 *
 * The threats, and where each is closed:
 *
 *   1. Reaching OUT of the card. A stylesheet that says `body { display:none }`
 *      or `.sidebar { … }` would restyle the application around the preview.
 *      Closed by rewriting every selector under `.tpl-scope` and having the
 *      sanitiser emit that wrapper itself.
 *   2. Fetching from a third party. `@import`, `@font-face` and a `url()` on any
 *      other host are how a stylesheet phones home. Closed by dropping those
 *      at-rules and pinning `url()` to `https:` or `data:image/`.
 *   3. Escaping the page box. `position:fixed` and `sticky` are laid out against
 *      the VIEWPORT, so they survive outside the card. Closed by the value
 *      pattern; `relative` and `absolute` stay, bounded by the wrapper's own
 *      `position:relative`.
 *   4. Script. Still `<script>` and `on*`, still refused, and CSS cannot execute
 *      any on its own in a browser this decade.
 *
 * The idempotence case is not a nicety: sanitisation runs on SAVE and again on
 * RENDER, so a stylesheet is parsed at least twice. Prefixing twice would give
 * `.tpl-scope .tpl-scope .x`, which matches nothing — a card that was fine
 * yesterday quietly loses every style.
 *
 *   npm run ci:templatecss
 */
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { CSS_SCOPE_CLASS } from '@/lib/html/sanitize-css';

let failures = 0;

function check(name: string, ok: boolean) {
  console.log(`  ${ok ? '✓' : '✗'} ${name}`);
  if (!ok) failures += 1;
}

const scope = `.${CSS_SCOPE_CLASS}`;

console.log('\n1. A stylesheet survives, scoped to the card');

const styled = sanitizeTemplateHtml(
  `<style>.grey-bg{background-color:#fdc06d}</style><div class="grey-bg">x</div>`,
);
check('the rule is kept', styled.includes('background-color:#fdc06d'));
check('the selector is scoped', styled.includes(`${scope} .grey-bg`));
check('the wrapper carries the scope', styled.includes(`class="${CSS_SCOPE_CLASS}"`));
check(
  'and is positioned, so an absolute child cannot leave it',
  /class="tpl-scope"\s+style="position:relative"/.test(styled),
);

console.log('\n2. The layout a printed progress card is actually built from');

const artwork = sanitizeTemplateHtml(
  `<style>.page-2{background:url('https://static.nexterp.in/page_bg-2.jpg') no-repeat center center;height:912px}` +
    `.badge{position:absolute;right:-62px;top:-78px;z-index:2}` +
    `@media print{.page-2{color:#000}}</style><div class="page-2"><div class="badge">x</div></div>`,
);
check('a background image on https is kept', artwork.includes('page_bg-2.jpg'));
check('absolute placement is kept', artwork.includes('position:absolute'));
check('negative offsets are kept', artwork.includes('top:-78px'));
check('z-index is kept', artwork.includes('z-index:2'));
check('@media survives and its children are scoped', /@media print\{\s*\.tpl-scope \.page-2/.test(artwork));

console.log('\n3. A stylesheet cannot reach the application around it');

const escaping = sanitizeTemplateHtml(`<style>body{margin:0}*{color:red}</style><p>x</p>`);
check('`body` collapses INTO the scope', escaping.includes(`${scope}{margin:0}`));
check('`*` does too, rather than being prefixed by it', !/\*/.test(escaping));
check('nothing selects outside the wrapper', !/(^|[^.\w])body\s*\{/.test(escaping));

console.log('\n4. It cannot fetch from anywhere else');

for (const [name, css] of [
  ['@import', `@import url('https://evil.test/x.css');`],
  ['@font-face', `@font-face{font-family:x;src:url(https://evil.test/f.woff)}`],
] as const) {
  const out = sanitizeTemplateHtml(`<style>${css}.a{color:red}</style><p>x</p>`);
  check(`${name} is dropped`, !out.includes('evil.test'));
  check(`  …and the rest of the sheet survives`, out.includes('color:red'));
}

for (const [name, value] of [
  ['javascript:', 'url(javascript:alert(1))'],
  ['plain http', 'url(http://evil.test/x.png)'],
  ['a foreign https host in a NON-url property', 'red;behavior:url(https://evil.test/x.htc)'],
] as const) {
  const out = sanitizeTemplateHtml(`<style>.a{background-image:${value}}</style><p>x</p>`);
  check(`${name} is refused`, !out.includes('evil.test') && !out.includes('javascript:'));
}

const nonUrlProperty = sanitizeTemplateHtml(
  `<style>.a{color:url(https://static.nexterp.in/x.png)}</style><p>x</p>`,
);
check('a url() in a property that takes none is refused', !nonUrlProperty.includes('nexterp'));

console.log('\n5. It cannot escape the page box');

const fixed = sanitizeTemplateHtml(`<style>.a{position:fixed;top:0;color:red}</style><p>x</p>`);
check('position:fixed is dropped', !fixed.includes('fixed'));
check('  …and the rest of the rule survives', fixed.includes('color:red'));

const sticky = sanitizeTemplateHtml(`<div style="position:sticky;color:red">x</div>`);
check('position:sticky is dropped inline too', !sticky.includes('sticky'));

console.log('\n6. Script is still refused, stylesheet or no stylesheet');

const scripted = sanitizeTemplateHtml(
  `<style>.a{color:red}</style><script>alert(1)</script><div onclick="alert(1)">x</div>`,
);
check('no <script>', !scripted.includes('<script'));
check('no handler', !/onclick/i.test(scripted));
check('no leaked script text', !scripted.includes('alert(1)'));

console.log('\n7. Sanitising twice changes nothing');
/*
 * Runs on save AND on render. A second prefix would give `.tpl-scope
 * .tpl-scope .x` — matching nothing — and a second wrapper would nest a div on
 * every read.
 */
const once = sanitizeTemplateHtml(
  `<style>.grey-bg{background-color:#fdc06d}.badge{position:absolute;top:-8px}</style>` +
    `<div class="grey-bg"><span class="badge">x</span></div>`,
);
const twice = sanitizeTemplateHtml(once);
const thrice = sanitizeTemplateHtml(twice);
check('the second pass is a fixed point', once === twice);
check('and so is the third', twice === thrice);
check('the scope is not doubled', !once.includes(`${scope} ${scope}`));
check('the wrapper is not nested', (once.match(/class="tpl-scope"/g) ?? []).length === 1);

console.log('\n8. A card with no stylesheet is untouched');
/*
 * Every card the block compiler produces is in this shape. It must not gain a
 * wrapper, or the layout of every existing design shifts by one nesting level.
 */
const plain = sanitizeTemplateHtml(`<table><tr><td style="color:#111">{{line_subject}}</td></tr></table>`);
check('no wrapper added', !plain.includes(CSS_SCOPE_CLASS));
check('no <style> added', !plain.includes('<style'));
check('the token survives', plain.includes('{{line_subject}}'));

/* -------------------------------------------------------------------------- */
console.log('\nWeb fonts — a card may fetch a typeface and nothing else');

/*
 * A school's own card names real typefaces, and without them it prints in a
 * fallback and the layout it was measured against moves. But
 * `<link rel="stylesheet">` pulls in CSS this module never gets to read, so the
 * door is opened exactly as wide as a font and no wider: two hosts, https, and
 * the tag rebuilt from scratch so nothing rides along inside it.
 */
const linkIn = (html: string) => /<link[^>]*>/.exec(sanitizeTemplateHtml(html))?.[0] ?? '';

check(
  'a Google Fonts stylesheet survives',
  linkIn('<link href="https://fonts.googleapis.com/css2?family=Poppins" rel="stylesheet" /><p>x</p>')
    .includes('fonts.googleapis.com'),
);
check(
  'so does a preconnect to the font CDN',
  linkIn('<link href="https://fonts.gstatic.com" rel="preconnect" /><p>x</p>').includes('gstatic'),
);
check(
  'any other host is refused',
  linkIn('<link href="https://evil.example/x.css" rel="stylesheet" /><p>x</p>') === '',
);
check(
  'http is refused even on an allowed host',
  linkIn('<link href="http://fonts.googleapis.com/c.css" rel="stylesheet" /><p>x</p>') === '',
);
check(
  'a rel this has no business serving is refused',
  linkIn('<link href="https://fonts.googleapis.com/a" rel="import" /><p>x</p>') === '',
);
/* The tag is rebuilt rather than passed through, which is what stops an
   attribute the sanitiser never examines from riding along inside it. */
check(
  'an onload rider does not survive the rebuild',
  !linkIn('<link rel="stylesheet" href="https://fonts.googleapis.com/a" onload="alert(1)" /><p>x</p>')
    .includes('onload'),
);
check(
  'a font link and a stylesheet coexist, still scoped',
  (() => {
    const out = sanitizeTemplateHtml(
      '<link href="https://fonts.googleapis.com/css2?family=Poppins" rel="stylesheet" />' +
        '<style>.hide{display:none !important}</style><p class="hide">y</p>',
    );
    return out.includes('fonts.googleapis.com') && out.includes(`${CSS_SCOPE_CLASS} .hide`);
  })(),
);

/* -------------------------------------------------------------------------- */
console.log('\nA wide table can break a long word');

/*
 * `table-layout: fixed` is allowed, and it hands every column the same width —
 * so a consolidated card with thirteen columns gives "Annual Examination" about
 * twelve millimetres. Without a way to break the word the heading prints ON TOP
 * of the cell beside it, which is what a real card did before these were
 * allowed. All four are inert text layout: they fetch nothing and cannot reach
 * outside the element.
 */
const wrapped = sanitizeTemplateHtml(
  '<style>.rc-tbl td{overflow-wrap:anywhere;word-break:break-word;' +
    'word-wrap:break-word;hyphens:auto;table-layout:fixed}</style><p>x</p>',
);
for (const property of ['overflow-wrap', 'word-break', 'word-wrap', 'hyphens']) {
  check(`${property} survives`, wrapped.includes(property));
}

/* And the values are still bounded — the allow-list is a list, not a hole. */
check(
  'a value outside the list is refused',
  !sanitizeTemplateHtml('<style>.a{word-break:url(x)}</style><p>y</p>').includes('word-break'),
);
check(
  'and so is an invented keyword',
  !sanitizeTemplateHtml('<style>.a{hyphens:expression(1)}</style><p>y</p>').includes('hyphens'),
);

/*
 * The background must be able to COVER the page. Without `background-size` the
 * image paints at its own size in the middle of the card while the tables run
 * past both edges — the misalignment a real card showed.
 */
check(
  'background-size survives so a page background can cover',
  sanitizeTemplateHtml(
    '<style>.page{background:url(https://static.nexterp.in/bg.jpg) no-repeat;background-size:100% 100%}</style><p>x</p>',
  ).includes('background-size'),
);

console.log(
  failures === 0
    ? '\nG-CSS: PASS — a template may style itself and may not leave the card.'
    : `\nG-CSS: FAIL — ${failures} check(s) failed.`,
);
process.exit(failures === 0 ? 0 : 1);
