import sanitizeHtml from 'sanitize-html';

import { CSS_SCOPE_CLASS, sanitizeTemplateCss } from '@/lib/html/sanitize-css';

/**
 * Server-side sanitisation for designed templates.
 *
 * Implements docs/architecture/admission/14-form-designer.md §14.9.
 *
 * WHY THIS EXISTS, stated plainly: a template is HTML that one user authors and
 * every other user's browser later executes when they preview or print a record.
 * Without this, anyone who can edit a template can run script in the session of
 * the registrar, the principal and the accountant — which is stored XSS with a
 * WYSIWYG front end. The Flutter reference this module is ported from configures
 * CKEditor 4.7.1 with `allowedContent: true` and a Source view that accepts
 * `<script>`, so the hole is the design as it stands there.
 *
 * Applied at BOTH ends, deliberately:
 *   - on save, so bad markup never reaches the database;
 *   - on render, because templates saved before this file existed are already in
 *     the database and a sanitiser that only runs on the write path does nothing
 *     about them.
 *
 * It is not a substitute for the permission gate. Editing templates is
 * `admission.settings:configure` and should be held by very few people; this is
 * what stops one of those few from being catastrophic.
 */

/** Tags a school actually needs to lay out a form. */
const ALLOWED_TAGS = [
  // structure
  'div', 'span', 'p', 'br', 'hr', 'section', 'article', 'header', 'footer', 'main', 'aside',
  // text
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup',
  'small', 'mark', 'blockquote', 'pre', 'code', 'abbr', 'cite', 'q',
  // lists
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  // tables — the backbone of every printed Indian admission form
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col',
  // media and links
  'img', 'figure', 'figcaption', 'a',
  // CKEditor 5 emits these
  'figcaption', 'oembed',
];

const ALLOWED_ATTRIBUTES: sanitizeHtml.IOptions['allowedAttributes'] = {
  /*
    `data-hide-if-empty` names one or more merge tokens and nothing else — the
    merge drops the row when all of them resolve empty. Inert: it is never read
    as script, never reaches a stylesheet, and a browser ignores it entirely.
    Allowed because a fixed row cannot disappear on its own the way a repeating
    one does, and a card laid out for ten subjects printed four ruled empty
    rows for a class that teaches six.
  */
  /*
    The formatting family (`formatting.ts`) is inert in exactly the same way,
    and for the same reason has to survive the sanitiser: a school writes
    `data-case="upper"` on a cell and the merge reads it back at print time.
    None of them is ever evaluated, reaches a stylesheet, or is read as script
    — `data-colour` is matched against a fixed pattern by `safeColour` before
    a single character of it is written into a `style`, so a value that could
    close the attribute never gets that far.
  */
  '*': [
    /*
      `data-block-id` / `data-block-type` delimit the region of the card one
      block compiled to. They are inert — no engine reads them, no printer
      renders them — and they are what lets the block designer re-open a card
      whose HTML has been edited by hand and keep both halves. Stripping them
      is what made the two editors one-way. See `blocksFromHtml`.
    */
    'data-block-id', 'data-block-type',
    'style', 'class', 'id', 'title', 'dir', 'lang', 'align', 'data-hide-if-empty',
    'data-case', 'data-trim', 'data-digits', 'data-date', 'data-fill',
    'data-colour', 'data-color', 'data-colour-when', 'data-color-when',
  ],
  a: ['href', 'name', 'target', 'rel'],
  img: ['src', 'alt', 'width', 'height', 'loading'],
  table: ['border', 'cellpadding', 'cellspacing', 'width', 'summary'],
  td: ['colspan', 'rowspan', 'width', 'height', 'valign', 'nowrap'],
  th: ['colspan', 'rowspan', 'width', 'height', 'valign', 'scope'],
  col: ['span', 'width'],
  /*
    A rule with a width is how a printed document draws a bar. The card
    compiler uses it for the per-subject graph, and it has to be an ATTRIBUTE:
    a template is sanitised BEFORE its merge tokens are substituted, so
    `style="width:{{line_bar}}%"` is not a length yet and the declaration is
    dropped. HTML maps `hr@width` to the width property, percentages included.
  */
  hr: ['width', 'size', 'noshade'],
  colgroup: ['span'],
  ol: ['start', 'type', 'reversed'],
  li: ['value'],
};

/**
 * Every `on*` handler is refused by omission — sanitize-html drops any attribute
 * not on the allow-list, so `onclick`, `onerror` and `onload` never survive.
 * They are named here only so a future reader does not "helpfully" add `'*': ['*']`.
 */
const FORBIDDEN_TAGS = [
  'script', 'style', 'iframe', 'object', 'embed', 'applet', 'form', 'input',
  'button', 'select', 'textarea', 'option', 'link', 'meta', 'base', 'noscript',
  'svg', 'math', 'template', 'slot', 'frame', 'frameset', 'portal',
];

/**
 * CSS properties a print layout legitimately needs.
 *
 * This list guards BOTH the inline `style` attribute and — via
 * `isAllowedDeclaration` — every declaration inside a `<style>` block, so a
 * property safe in one place and refused in the other cannot happen.
 *
 * `position` used to be absent altogether, because `fixed` escapes the print
 * flow and can cover the page. It is present now with `fixed` and `sticky`
 * struck out by the pattern, which is the narrower statement of the same rule —
 * see the note on the property itself.
 */
const ALLOWED_STYLES: Record<string, RegExp[]> = {
  // box
  width: [/^\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  height: [/^\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  'min-width': [/^\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  'max-width': [/^\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  'min-height': [/^\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  'max-height': [/^\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  margin: [/^[\d.\s-]+(px|pt|mm|cm|in|%|em|rem|auto)?[\d.\s\w%-]*$/i],
  'margin-top': [/^-?\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  'margin-bottom': [/^-?\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  'margin-left': [/^-?\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem|auto)$/i],
  'margin-right': [/^-?\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem|auto)$/i],
  padding: [/^[\d.\s]+(px|pt|mm|cm|in|%|em|rem)?[\d.\s\w%]*$/i],
  'padding-top': [/^\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  'padding-bottom': [/^\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  'padding-left': [/^\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  'padding-right': [/^\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  // type
  color: [/^#[0-9a-f]{3,8}$/i, /^rgba?\([\d\s.,%]+\)$/i, /^[a-z]+$/i],
  'background-color': [/^#[0-9a-f]{3,8}$/i, /^rgba?\([\d\s.,%]+\)$/i, /^[a-z]+$/i],
  /*
    A background may now name an IMAGE as well as a colour — the artwork every
    printed progress card is built on. The scheme is pinned in the pattern
    itself rather than left to the CSS sanitiser, because this same list also
    guards the inline `style` attribute, which that sanitiser never sees:
    `https:` only (a card is served over https, and mixed content prints as a
    broken image) or the `data:image/` a pasted crest arrives as.
  */
  background: [
    /^#[0-9a-f]{3,8}$/i,
    /^rgba?\([\d\s.,%]+\)$/i,
    /^[a-z]+$/i,
    /^url\((['"]?)(https:\/\/[^\s"')]+|data:image\/[a-z+]+;base64,[a-z0-9+/=]+)\1\)(\s+[\w\s%.#-]+)?$/i,
  ],
  'background-image': [
    /^none$/i,
    /^url\((['"]?)(https:\/\/[^\s"')]+|data:image\/[a-z+]+;base64,[a-z0-9+/=]+)\1\)$/i,
  ],
  'background-size': [/^(auto|cover|contain)$/i, /^[\d.\s]+(px|pt|mm|cm|in|%|em|rem)[\d.\s\w%]*$/i],
  'background-repeat': [/^(repeat|no-repeat|repeat-x|repeat-y|space|round)$/i],
  'background-position': [/^[\w\s%.-]+$/i],
  /**
   * Placement, minus the two values that escape the document.
   *
   * `relative` and `absolute` are how artwork is laid over a page and are
   * bounded by the nearest positioned ancestor — which the sanitiser guarantees
   * by giving its own scope wrapper `position:relative`. `fixed` and `sticky`
   * are refused: both are positioned against the VIEWPORT, so they survive
   * outside the card and can cover another school's document, which is the
   * exact reason `position` was absent from this list altogether until now.
   */
  position: [/^(static|relative|absolute)$/i],
  top: [/^-?\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i, /^auto$/i],
  right: [/^-?\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i, /^auto$/i],
  bottom: [/^-?\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i, /^auto$/i],
  left: [/^-?\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i, /^auto$/i],
  /* Two digits. Enough to stack artwork behind text, not enough to be worth
     arguing about, and it cannot leave the card in any case. */
  'z-index': [/^-?\d{1,2}$/],
  'box-sizing': [/^(content-box|border-box)$/i],
  'font-family': [/^[\w\s,'"-]+$/],
  'font-size': [/^\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  'font-weight': [/^(normal|bold|bolder|lighter|[1-9]00)$/i],
  'font-style': [/^(normal|italic|oblique)$/i],
  'line-height': [/^\d+(\.\d+)?(px|pt|em|rem|%)?$/i],
  'letter-spacing': [/^-?\d+(\.\d+)?(px|pt|em|rem)$/i],
  'text-align': [/^(left|right|center|justify|start|end)$/i],
  'text-decoration': [/^[\w\s-]+$/i],
  'text-transform': [/^(none|capitalize|uppercase|lowercase)$/i],
  'text-indent': [/^-?\d+(\.\d+)?(px|pt|mm|cm|in|%|em|rem)$/i],
  'white-space': [/^(normal|nowrap|pre|pre-wrap|pre-line)$/i],
  /*
   * Breaking a long word inside a narrow cell.
   *
   * `table-layout: fixed` is allowed, and it hands every column the same width
   * — so a consolidated card with thirteen columns gives "Annual Examination"
   * about twelve millimetres, and the heading runs straight over the cell
   * beside it. Without one of these there is no way for a school to say
   * "break it instead": the text has nowhere to go and the table prints
   * overlapping.
   *
   * All three are inert text layout. They fetch nothing, position nothing
   * outside the element, and cannot reach past the card — which is why they
   * belong here and `position` does not.
   *
   * `word-wrap` is the old name browsers still honour; a school pasting a
   * design from elsewhere will have written it.
   */
  'overflow-wrap': [/^(normal|break-word|anywhere)$/i],
  'word-break': [/^(normal|break-all|keep-all|break-word)$/i],
  'word-wrap': [/^(normal|break-word)$/i],
  hyphens: [/^(none|manual|auto)$/i],
  'vertical-align': [/^[\w%-.]+$/i],
  // borders
  border: [/^[\d.]+(px|pt|mm)?\s+\w+\s*(#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d\s.,%]+\))?$/i],
  'border-top': [/^[\d.]+(px|pt|mm)?\s+\w+\s*(#[0-9a-f]{3,8}|[a-z]+)?$/i],
  'border-bottom': [/^[\d.]+(px|pt|mm)?\s+\w+\s*(#[0-9a-f]{3,8}|[a-z]+)?$/i],
  'border-left': [/^[\d.]+(px|pt|mm)?\s+\w+\s*(#[0-9a-f]{3,8}|[a-z]+)?$/i],
  'border-right': [/^[\d.]+(px|pt|mm)?\s+\w+\s*(#[0-9a-f]{3,8}|[a-z]+)?$/i],
  'border-color': [/^[#\w\s(),.%]+$/i],
  'border-style': [/^[\w\s]+$/i],
  'border-width': [/^[\d.\s]+(px|pt|mm)?[\d.\s\w]*$/i],
  'border-radius': [/^[\d.\s]+(px|pt|mm|%)?[\d.\s\w%]*$/i],
  'border-collapse': [/^(collapse|separate)$/i],
  /*
    Two keywords and nothing else. A printed bar chart is drawn as table cells
    whose widths are `width="…"` attributes — the only way to size a cell that
    survives this sanitiser, because a style VALUE is checked against these
    patterns BEFORE the merge tokens are substituted. Auto layout lets content
    override those widths; `fixed` is what makes them mean what they say.
  */
  'table-layout': [/^(auto|fixed)$/i],
  'border-spacing': [/^[\d.\s]+(px|pt|mm)?$/i],
  // flow
  display: [/^(block|inline|inline-block|flex|inline-flex|grid|table|table-cell|table-row|none|list-item)$/i],
  float: [/^(left|right|none)$/i],
  clear: [/^(left|right|both|none)$/i],
  overflow: [/^(visible|hidden|auto|scroll)$/i],
  /**
   * How a photo fills its box. Needed by ID cards, where the frame is a fixed
   * size and the uploads are whatever a parent sent — without it a portrait
   * either distorts or leaves white gaps. Safe: it changes nothing but the
   * painting of an image inside bounds the layout already decided.
   */
  'object-fit': [/^(fill|contain|cover|none|scale-down)$/i],
  'object-position': [/^[\w\s%.-]+$/i],
  'list-style-type': [/^[\w-]+$/i],
  'list-style-position': [/^(inside|outside)$/i],
  // print — the reason this whole module exists
  'page-break-after': [/^(auto|always|avoid|left|right)$/i],
  'page-break-before': [/^(auto|always|avoid|left|right)$/i],
  'page-break-inside': [/^(auto|avoid)$/i],
  'break-after': [/^(auto|always|avoid|page)$/i],
  'break-before': [/^(auto|always|avoid|page)$/i],
  'break-inside': [/^(auto|avoid)$/i],
};

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: ALLOWED_ATTRIBUTES,
  allowedStyles: { '*': ALLOWED_STYLES },
  // http/https for links; images additionally may be data: URIs, because a
  // pasted logo arrives base64-inlined and refusing it silently deletes the
  // school crest from their form.
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https', 'data'] },
  allowProtocolRelative: false,
  // Drop the contents of anything refused. Without this, `<script>alert(1)`
  // survives as the visible text `alert(1)` in the middle of the form.
  nonTextTags: [...FORBIDDEN_TAGS, 'title'],
  disallowedTagsMode: 'discard',
  enforceHtmlBoundary: false,
  parseStyleAttributes: true,
  transformTags: {
    // A link that leaves the school's site opens in a new tab and cannot reach
    // back into it via window.opener.
    a: (tagName, attribs) => {
      const href = attribs.href ?? '';
      const external = /^https?:/i.test(href);
      return {
        tagName,
        attribs: external
          ? { ...attribs, target: '_blank', rel: 'noopener noreferrer' }
          : attribs,
      };
    },
  },
};

/**
 * Sanitise a designed template.
 *
 * Server-only by convention rather than by `import 'server-only'`: the same
 * function is useful in a unit test, and this module imports nothing that would
 * break in a client bundle. It is never *relied* on client-side — a sanitiser
 * that runs only in the browser sanitises nothing, because the request that
 * matters is the one that skips the browser.
 */
/**
 * Whether one declaration survives — the SAME list the inline `style` attribute
 * is checked against, handed to the CSS sanitiser so there is one answer to
 * "is this property allowed" rather than two that drift.
 */
function isAllowedDeclaration(property: string, value: string): boolean {
  const patterns = ALLOWED_STYLES[property];
  if (!patterns) return false;
  const trimmed = value.trim().replace(/\s*!important$/i, '');
  return patterns.some((pattern) => pattern.test(trimmed));
}

/**
 * A `<style>` block, closing tag optional.
 *
 * The `|$` matters: an unclosed `<style>` is malformed input, and without it
 * the block would slip past extraction and be handled by `sanitize-html`
 * instead — which drops the tag but, since `style` is in `nonTextTags`, drops
 * its contents too. Catching it here means the same CSS filter runs on it.
 */
const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)(?:<\/style\s*>|$)/gi;

const LINK_TAG = /<link\b[^>]*>/gi;

/**
 * Web-font providers a template may reach.
 *
 * ── Why an allow-list and not "any https stylesheet" ────────────────────────
 * A school's own card names real typefaces — Poppins, Chelsea Market — and
 * without them the card prints in a fallback and the layout it was measured
 * against moves. So the `<link>` has to be allowed for the design to be the
 * design.
 *
 * But `<link rel="stylesheet">` pulls in CSS this module never gets to read:
 * the whole sheet arrives at render time, from whoever is on the other end.
 * Restricted to the two hosts that serve nothing but `@font-face` rules, so
 * what a template can fetch is a typeface and not an arbitrary stylesheet
 * belonging to whoever the author chose.
 *
 * `<link>` is still refused everywhere else — it stays in FORBIDDEN_TAGS, and
 * these are lifted out before `sanitize-html` runs, exactly as `<style>` is.
 */
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);

/** `rel` values that make sense for a font, and no others. */
const FONT_RELS = new Set(['stylesheet', 'preconnect', 'dns-prefetch']);

/**
 * A font link, rebuilt from scratch rather than passed through.
 *
 * Only `rel`, `href` and `crossorigin` come out the other side — rebuilding is
 * what stops an `onload`, an `integrity` or an `as` from riding along inside a
 * tag the sanitiser never examines.
 */
function fontLink(tag: string): string | null {
  const attr = (name: string) =>
    new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);

  const rel = attr('rel');
  const href = attr('href');
  if (!rel || !href) return null;

  const relValue = (rel[2] ?? rel[3] ?? '').trim().toLowerCase();
  const hrefValue = (href[2] ?? href[3] ?? '').trim();
  if (!FONT_RELS.has(relValue)) return null;

  let parsed: URL;
  try {
    parsed = new URL(hrefValue);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || !FONT_HOSTS.has(parsed.hostname)) return null;

  const cross = relValue === 'preconnect' ? ' crossorigin=""' : '';
  return `<link rel="${relValue}" href="${parsed.toString().replace(/"/g, '&quot;')}"${cross} />`;
}

export function sanitizeTemplateHtml(html: string): string {
  if (!html) return '';

  /*
    Stylesheets come out BEFORE `sanitize-html` runs, and go back after.

    Not because it would refuse them — it would, and that was the old behaviour
    — but because it escapes text: CSS left in the document comes back with
    `>` as `&gt;`, so every child selector in the sheet quietly stops matching.
    Extracting sidesteps the escaping entirely and lets the CSS be parsed by a
    CSS parser, which is what it needs.
  */
  const sheets: string[] = [];
  const withoutStyle = html.replace(STYLE_BLOCK, (_whole, css: string) => {
    sheets.push(css);
    return '';
  });

  /*
    Font links come out on the same principle and for the same reason: `link`
    is a forbidden tag, so leaving them in would simply discard them. See
    `fontLink` for what survives and why it is rebuilt rather than kept.
  */
  const fonts: string[] = [];
  const body = withoutStyle.replace(LINK_TAG, (tag) => {
    const kept = fontLink(tag);
    if (kept && !fonts.includes(kept)) fonts.push(kept);
    return '';
  });

  const clean = sanitizeHtml(body, OPTIONS);
  const head = fonts.join('');
  if (sheets.length === 0) return head ? head + clean : clean;

  const css = sheets
    .map((sheet) => sanitizeTemplateCss(sheet, isAllowedDeclaration))
    .filter((result) => result.kept)
    .map((result) => result.css)
    .join('\n');

  if (!css) return head ? head + clean : clean;

  /*
    The scope the CSS sanitiser rewrote every selector to sit under. Added here
    rather than by each renderer so it cannot be forgotten by one of them —
    and `position:relative` on it is what keeps an `absolute` child inside the
    card instead of against the viewport.

    Idempotent: sanitisation runs on save and again on render, and wrapping
    twice would nest a new div on every read. The declaration carries no
    trailing semicolon because the style parser strips one, and a first pass
    whose output differs from the second reads as a template that keeps
    changing on its own.
  */
  if (clean.trimStart().startsWith(`<div class="${CSS_SCOPE_CLASS}"`)) {
    return `${head}<style>${css}</style>${clean}`;
  }

  return (
    `${head}<style>${css}</style>` +
    `<div class="${CSS_SCOPE_CLASS}" style="position:relative">${clean}</div>`
  );
}

/** What sanitisation removed, for telling the author rather than silently editing their work. */
export interface SanitizeReport {
  clean: string;
  changed: boolean;
  removed: string[];
}

/**
 * Sanitise and report.
 *
 * The designer uses this so a save that strips something says so. Silently
 * rewriting somebody's markup and returning "Saved" is how a school concludes
 * the editor is broken and goes back to Word.
 */
export function sanitizeTemplateWithReport(html: string): SanitizeReport {
  const clean = sanitizeTemplateHtml(html);
  const removed: string[] = [];

  for (const tag of FORBIDDEN_TAGS) {
    /*
      `style` is on that list so that a block the extractor could not reach is
      still dropped whole — but a stylesheet is now normally KEPT, filtered and
      scoped. Reporting it as removed every time somebody writes one is the
      report crying wolf, which is how a school learns to ignore it. Only say so
      when nothing survived.
    */
    if (tag === 'style') continue;
    if (new RegExp(`<${tag}[\\s>/]`, 'i').test(html)) removed.push(`<${tag}>`);
  }

  if (/<style[\s>]/i.test(html) && !clean.includes('<style>')) {
    removed.push('the stylesheet (nothing in it was allowed)');
  }

  if (/\son[a-z]+\s*=/i.test(html)) removed.push('inline event handlers');
  if (/javascript:/i.test(html)) removed.push('javascript: URLs');
  if (/@import/i.test(html)) removed.push('@import');
  if (/@font-face/i.test(html)) removed.push('@font-face');
  if (/position\s*:\s*(fixed|sticky)/i.test(html)) removed.push('position: fixed / sticky');
  // The two schemes a background may not name — see `background-image` above.
  if (/url\(\s*['"]?http:/i.test(html)) removed.push('http: image URLs (https only)');

  return { clean, changed: clean !== html, removed: [...new Set(removed)] };
}
