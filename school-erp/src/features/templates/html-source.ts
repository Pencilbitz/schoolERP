/**
 * What the HTML source view knows about the text it is showing.
 *
 * ── Why this is a module and not part of the editor component ───────────────
 * The source view has to answer four questions that have nothing to do with
 * React: what colour is each character, where does a caret sit in line/column
 * terms, where are the matches for what was typed in the find box, and what
 * does this document look like once it is laid out properly. All four are pure
 * string work, all four are the kind of thing that is wrong at the edges, and
 * all four are testable here in a way they never would be inside a component
 * that also owns a textarea, a scroll container and a gutter.
 *
 * ── The one rule the scanner must never break ───────────────────────────────
 * `scanHtml` returns spans that TILE the input: every character belongs to
 * exactly one span, in order, with no gaps and no overlaps. The syntax overlay
 * is painted underneath a transparent textarea, so a single dropped or doubled
 * character shifts every glyph after it and the caret stops landing where the
 * user is pointing. `npm run ci:htmlsource` is what holds that — and it has
 * already caught one such gap, in the last character of a half-typed attribute.
 */

/** The kinds of thing a template's HTML is made of, for colouring. */
export type SpanKind =
  | 'text'
  | 'comment'
  | 'doctype'
  | 'tag'
  | 'attr'
  | 'value'
  /** `{{token}}`, `$!code`, `$!{code}` and `$[page]` — the merge vocabulary. */
  | 'token'
  /** `#if`, `#foreach`, `#end` — the directive pass, which fails as a whole. */
  | 'directive';

export interface Span {
  start: number;
  end: number;
  kind: SpanKind;
}

/**
 * Both spellings of a merge reference, plus the page counter.
 *
 * Kept deliberately in step with `allTokensIn` in `merge.ts` and `codesIn` in
 * `variables.ts`. A designer who can see that `$!studentname` is coloured as a
 * token knows the engine will read it; one that stays black is a typo they can
 * find without saving and printing.
 */
const TOKEN = /\{\{\s*[a-z0-9_]+\s*\}\}|\$!\{?[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)?\}?|\$\[page\]/gi;

/** `#if(...)`, `#{if}(...)`, `#end` — the keyword itself, not its arguments. */
const DIRECTIVE = /#(?:\{(?:if|elseif|else|end|set|foreach)\}|(?:if|elseif|else|end|set|foreach)\b)/gi;

/** Tags that carry no closing tag and therefore never open a level of indent. */
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'source', 'track', 'wbr',
]);

/**
 * Tags the formatter is allowed to put on a line of their own.
 *
 * Inline tags are deliberately absent. Breaking `<span>a</span><span>b</span>`
 * across lines inserts whitespace the browser then renders as a space, and on a
 * printed card that is the difference between `12/50` and `12 / 50` in a column
 * measured to the millimetre. The formatter may only ever add whitespace where
 * HTML already ignores it.
 */
const BLOCK_TAGS = new Set([
  'html', 'head', 'body', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside',
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'hr',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col',
  'figure', 'figcaption', 'style', 'link',
]);

/** Inside these, every character is significant and nothing is re-indented. */
const VERBATIM_TAGS = new Set(['pre', 'style', 'script', 'textarea']);

/* ------------------------------------------------------------------------- */
/* Scanning                                                                   */
/* ------------------------------------------------------------------------- */

/**
 * Split `[start, end)` into token spans and plain runs of `base`.
 *
 * Used for ordinary text AND for the inside of an attribute value, because
 * `style="width:{{line_bar}}%"` is where half the merge vocabulary on a report
 * card actually lives — and a token that is invisible inside an attribute is
 * one nobody checks.
 */
function withTokens(source: string, start: number, end: number, base: SpanKind, out: Span[]): void {
  if (end <= start) return;
  const slice = source.slice(start, end);

  const marks: Span[] = [];
  for (const pattern of [TOKEN, DIRECTIVE] as const) {
    pattern.lastIndex = 0;
    for (const match of slice.matchAll(pattern)) {
      const at = match.index ?? 0;
      marks.push({
        start: start + at,
        end: start + at + match[0].length,
        kind: pattern === TOKEN ? 'token' : 'directive',
      });
    }
  }
  marks.sort((a, b) => a.start - b.start);

  let cursor = start;
  for (const mark of marks) {
    // A directive keyword found inside a token (or vice versa) would overlap;
    // first match wins, because tiling matters more than which colour is right.
    if (mark.start < cursor) continue;
    if (mark.start > cursor) out.push({ start: cursor, end: mark.start, kind: base });
    out.push(mark);
    cursor = mark.end;
  }
  if (cursor < end) out.push({ start: cursor, end, kind: base });
}

/**
 * Colour every character of a template.
 *
 * Not a parser: it never builds a tree and never decides whether the markup is
 * valid. Source views are read while the document is half-typed, and a scanner
 * that gives up on `<div class="` would leave the rest of the file black at
 * precisely the moment somebody needs to see it.
 */
export function scanHtml(source: string): Span[] {
  const out: Span[] = [];
  const length = source.length;
  let i = 0;

  while (i < length) {
    const next = source.indexOf('<', i);

    if (next === -1) {
      withTokens(source, i, length, 'text', out);
      break;
    }
    if (next > i) withTokens(source, i, next, 'text', out);
    i = next;

    if (source.startsWith('<!--', i)) {
      const close = source.indexOf('-->', i + 4);
      const end = close === -1 ? length : close + 3;
      out.push({ start: i, end, kind: 'comment' });
      i = end;
      continue;
    }

    if (source.startsWith('<!', i) || source.startsWith('<?', i)) {
      const close = source.indexOf('>', i);
      const end = close === -1 ? length : close + 1;
      out.push({ start: i, end, kind: 'doctype' });
      i = end;
      continue;
    }

    const name = /^<\/?([a-z][a-z0-9-]*)/i.exec(source.slice(i));
    if (!name) {
      // A bare `<` in prose. Ordinary text, not the start of a tag.
      out.push({ start: i, end: i + 1, kind: 'text' });
      i += 1;
      continue;
    }

    // `<name` / `</name` — the tag's own punctuation and its element name.
    out.push({ start: i, end: i + name[0].length, kind: 'tag' });
    i += name[0].length;

    // Attributes, until the closing `>` or the end of what has been typed.
    while (i < length && source[i] !== '>') {
      const char = source[i];

      if (/\s/.test(char)) {
        let j = i;
        while (j < length && /\s/.test(source[j])) j += 1;
        out.push({ start: i, end: j, kind: 'tag' });
        i = j;
        continue;
      }

      if (char === '"' || char === "'") {
        const close = source.indexOf(char, i + 1);
        const end = close === -1 ? length : close + 1;
        out.push({ start: i, end: i + 1, kind: 'value' });
        /*
          An unclosed quote runs to the end of what has been typed. Stopping one
          character short of it — which is right when there IS a closing quote —
          left the last character of a half-written attribute painted by nobody,
          and every glyph after it in the document one place out.
        */
        withTokens(source, i + 1, close === -1 ? length : end - 1, 'value', out);
        if (close !== -1) out.push({ start: end - 1, end, kind: 'value' });
        i = end;
        continue;
      }

      if (char === '=' || char === '/') {
        out.push({ start: i, end: i + 1, kind: 'tag' });
        i += 1;
        continue;
      }

      let j = i;
      while (j < length && !/[\s=>"'/]/.test(source[j])) j += 1;
      if (j === i) j += 1;
      // An unquoted attribute value looks exactly like an attribute name; both
      // are read as `attr`, which is honest — nobody writes either by accident.
      out.push({ start: i, end: j, kind: 'attr' });
      i = j;
    }

    if (i < length) {
      out.push({ start: i, end: i + 1, kind: 'tag' });
      i += 1;
    }

    /*
      `<style>` and `<script>` hold CSS and JS, not markup, and scanning their
      bodies as HTML paints every `{` black and every `<` as a broken tag. The
      whole body is taken as text in one span — merge tokens inside it still
      colour, which is what a card with `width:{{line_bar}}%` in its stylesheet
      needs.
    */
    const tagName = name[1].toLowerCase();
    if (!name[0].startsWith('</') && VERBATIM_TAGS.has(tagName)) {
      const closeTag = new RegExp(`</${tagName}\\s*>`, 'i').exec(source.slice(i));
      const bodyEnd = closeTag ? i + (closeTag.index ?? 0) : length;
      withTokens(source, i, bodyEnd, tagName === 'style' ? 'value' : 'text', out);
      i = bodyEnd;
    }
  }

  return out;
}

/* ------------------------------------------------------------------------- */
/* Lines and caret arithmetic                                                 */
/* ------------------------------------------------------------------------- */

/** Where each line begins. `lines[n]` is the offset of line `n + 1`'s first character. */
export function lineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

/** 1-based line and column for a caret offset — what the status bar reads out. */
export function caretPosition(source: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, source.length));
  const before = source.slice(0, clamped);
  const line = before.split('\n').length;
  const column = clamped - (before.lastIndexOf('\n') + 1) + 1;
  return { line, column };
}

/** First character of a 1-based line, clamped to the document. */
export function offsetOfLine(source: string, line: number): number {
  const starts = lineStarts(source);
  return starts[Math.max(0, Math.min(line - 1, starts.length - 1))];
}

/* ------------------------------------------------------------------------- */
/* Find                                                                       */
/* ------------------------------------------------------------------------- */

export interface Match {
  start: number;
  end: number;
}

/**
 * Every occurrence of `query`, left to right.
 *
 * Plain text, never a regular expression. A designer looking for `<td style="`
 * would otherwise be told their search is invalid because of the bracket, and
 * the one thing this box is for is finding a tag in a wall of markup.
 */
export function findMatches(source: string, query: string, caseSensitive: boolean): Match[] {
  if (!query) return [];
  const haystack = caseSensitive ? source : source.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();

  const found: Match[] = [];
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) break;
    found.push({ start: at, end: at + needle.length });
    // Overlapping matches are not counted twice: `aa` in `aaa` is one match
    // then another starting after it, which is what a Find box means by "2 of".
    from = at + needle.length;
  }
  return found;
}

/* ------------------------------------------------------------------------- */
/* Caret hand-off between the two views                                       */
/* ------------------------------------------------------------------------- */

/**
 * Move a caret offset out of the middle of markup.
 *
 * The source view's caret can sit anywhere — half way through `class="head"`,
 * inside a comment, between two attributes. None of those are places the
 * WYSIWYG editor has a position for, so a marker dropped there would either
 * break the tag it is inside or be swallowed with the comment. This walks
 * forward to the first place that IS a text position: just past the `>` of the
 * tag the caret is in, or past the end of the comment.
 *
 * Forward rather than backward on purpose. A designer who parked the caret
 * inside `<td` is about to type in that cell, and the start of the cell is
 * where they mean.
 */
export function snapCaretToText(source: string, offset: number): number {
  const at = Math.max(0, Math.min(offset, source.length));

  // Walk back to the nearest `<`; if a `>` comes first, the caret is already in
  // text and nothing needs moving.
  for (let i = at - 1; i >= 0; i -= 1) {
    const char = source[i];
    if (char === '>') return at;
    if (char !== '<') continue;

    if (source.startsWith('<!--', i)) {
      const close = source.indexOf('-->', i + 4);
      return close === -1 ? source.length : close + 3;
    }
    const close = source.indexOf('>', at);
    return close === -1 ? source.length : close + 1;
  }
  return at;
}

/**
 * The private-use character that stands in for the caret while a document
 * crosses between the two editors.
 *
 * U+E000 is in the Private Use Area: it has no meaning to HTML, no width worth
 * seeing, and — the property that matters — it survives CKEditor's data
 * pipeline as ordinary text, so the position it marks can be found again on the
 * other side. A character anyone might genuinely type would eventually be
 * mistaken for a caret in somebody's document.
 */
export const CARET_MARK = '\uE000';

/** Put the marker in, at a position the WYSIWYG editor can actually parse. */
export function markCaret(html: string, offset: number): string {
  const at = snapCaretToText(html, offset);
  return html.slice(0, at) + CARET_MARK + html.slice(at);
}

/** Take the marker out again, and say where it was. */
export function unmarkCaret(html: string): { html: string; caret: number } {
  const at = html.indexOf(CARET_MARK);
  if (at === -1) return { html, caret: 0 };
  return { html: html.slice(0, at) + html.slice(at + CARET_MARK.length), caret: at };
}

/* ------------------------------------------------------------------------- */
/* The stylesheet the WYSIWYG editor cannot hold                              */
/* ------------------------------------------------------------------------- */

/**
 * A template's `<style>` blocks and its font `<link>`s.
 *
 * Matches the sanitiser's own pattern, unclosed-block clause included: an
 * unterminated `<style>` is malformed input that a school WILL produce in the
 * source view, and one that slipped past this would be handed to CKEditor,
 * dropped on the floor, and take the rest of the document with it.
 */
const CHROME = /<style\b[^>]*>[\s\S]*?(?:<\/style\s*>|$)|<link\b[^>]*>/gi;

export interface TemplateChrome {
  /** The stylesheet and font links, in the order they were written. */
  chrome: string;
  /** Everything else — the markup CKEditor is able to edit. */
  body: string;
}

/**
 * Separate the parts CKEditor would destroy from the parts it can edit.
 *
 * ── The bug this exists to close ────────────────────────────────────────────
 * `<style>` is not an element CKEditor 5 has a model for, and the editor's HTML
 * support config refuses it besides. So a report card carrying a stylesheet —
 * which every card built since template stylesheets were allowed does — lost
 * the entire sheet the moment somebody opened the Design tab and typed one
 * character. The design still looked right in the editor, because the editor
 * was never showing the CSS anyway; it printed wrong afterwards, for everyone.
 *
 * The sheet is therefore lifted out before the editor sees the document and put
 * back on every read. It stays fully editable — in the Source view, where CSS
 * is edited anyway.
 */
export function splitTemplateChrome(html: string): TemplateChrome {
  if (!html) return { chrome: '', body: '' };
  const parts: string[] = [];
  const body = html.replace(CHROME, (match) => {
    parts.push(match.trim());
    return '';
  });
  return { chrome: parts.join('\n'), body: body.replace(/^\s*\n/, '') };
}

/** Put the stylesheet back in front of the markup, exactly as the sanitiser does. */
export function joinTemplateChrome(chrome: string, body: string): string {
  if (!chrome) return body;
  if (!body) return chrome;
  return `${chrome}\n${body}`;
}

/* ------------------------------------------------------------------------- */
/* Formatting                                                                 */
/* ------------------------------------------------------------------------- */

interface OpenTag {
  name: string;
  /** Whether anything inside this element has already been put on its own line. */
  broken: boolean;
}

/**
 * Lay a template out so it can be read.
 *
 * ── What it is allowed to change ────────────────────────────────────────────
 * Whitespace, in the two places HTML ignores it: between block-level tags, and
 * as indentation at the start of such a line. Nothing else. It does not
 * re-order attributes, does not re-case tags, does not close unclosed elements
 * and does not touch a single character inside `<pre>` or `<style>`.
 *
 * That restraint is the whole point. A pretty-printer that is merely *usually*
 * safe is one that, once a term, moves a signature block four millimetres on
 * every certificate a school has issued — and nobody connects that to having
 * pressed Format a fortnight earlier.
 */
export function formatTemplateHtml(source: string): string {
  if (!source.trim()) return source;

  const out: string[] = [];
  const stack: OpenTag[] = [];
  let atLineStart = true;
  const INDENT = '  ';

  const newline = () => {
    if (!atLineStart) out.push('\n');
    out.push(INDENT.repeat(stack.length));
    atLineStart = false;
    for (const open of stack) open.broken = true;
  };

  const write = (text: string) => {
    if (!text) return;
    out.push(text);
    atLineStart = text.endsWith('\n');
  };

  let i = 0;
  while (i < source.length) {
    const next = source.indexOf('<', i);

    if (next === -1 || next > i) {
      const end = next === -1 ? source.length : next;
      const text = source.slice(i, end);
      /*
        Formatting whitespace — a run that contains a line break — is thrown
        away, because this function is about to decide the line breaks itself.
        A run WITHOUT one is a space somebody typed between two words or two
        inline elements, and deleting it would join them.
      */
      if (!(text.trim() === '' && text.includes('\n'))) write(text);
      i = end;
      if (next === -1) break;
    }

    if (source.startsWith('<!--', i)) {
      const close = source.indexOf('-->', i);
      const end = close === -1 ? source.length : close + 3;
      newline();
      write(source.slice(i, end));
      i = end;
      continue;
    }

    const tag = /^<(\/?)([a-z][a-z0-9-]*)([^>]*?)(\/?)>/i.exec(source.slice(i));
    if (!tag) {
      // A doctype, a processing instruction, or a `<` that is just a `<`.
      const close = source.indexOf('>', i);
      const end = close === -1 ? source.length : close + 1;
      if (source.startsWith('<!', i) || source.startsWith('<?', i)) newline();
      write(source.slice(i, end));
      i = end;
      continue;
    }

    const [whole, closing, rawName, , selfClose] = tag;
    const name = rawName.toLowerCase();
    const block = BLOCK_TAGS.has(name);
    const empty = VOID_TAGS.has(name) || selfClose === '/';

    /*
      Verbatim elements are copied out whole — open tag, body and close tag —
      without a single character being touched. A stylesheet re-indented is a
      stylesheet whose `content: "  "` rules changed.
    */
    if (!closing && VERBATIM_TAGS.has(name)) {
      const close = new RegExp(`</${name}\\s*>`, 'i').exec(source.slice(i + whole.length));
      const end = close
        ? i + whole.length + (close.index ?? 0) + close[0].length
        : source.length;
      if (block) newline();
      write(source.slice(i, end));
      i = end;
      continue;
    }

    if (closing) {
      const open = stack.pop();
      // Only break before a closing tag when its element was broken open. An
      // element whose whole content fits on one line keeps it: `<td>18</td>`.
      if (block && open?.broken) {
        out.push('\n');
        atLineStart = false;
        out.push(INDENT.repeat(stack.length));
        for (const parent of stack) parent.broken = true;
      }
      write(whole);
      i += whole.length;
      continue;
    }

    if (block) newline();
    write(whole);
    if (!empty) stack.push({ name, broken: false });
    i += whole.length;
  }

  return out.join('').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

/* ------------------------------------------------------------------------- */
/* Edits the source view performs on a selection                              */
/* ------------------------------------------------------------------------- */

export interface TextEdit {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

/** The full lines a selection touches, as a `[start, end)` character range. */
function lineRange(source: string, from: number, to: number): [number, number] {
  const start = source.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
  let end = source.indexOf('\n', to);
  if (end === -1) end = source.length;
  return [start, end];
}

/** Tab — indent every touched line, or insert one level at the caret. */
export function indentSelection(source: string, from: number, to: number): TextEdit {
  const unit = '  ';
  if (from === to && !source.slice(lineRange(source, from, to)[0], from).trim()) {
    // An empty-so-far line: Tab means "go in one level", not "select a line".
    return {
      value: source.slice(0, from) + unit + source.slice(to),
      selectionStart: from + unit.length,
      selectionEnd: from + unit.length,
    };
  }
  if (from === to) {
    return {
      value: source.slice(0, from) + unit + source.slice(to),
      selectionStart: from + unit.length,
      selectionEnd: from + unit.length,
    };
  }

  const [start, end] = lineRange(source, from, to);
  const block = source.slice(start, end);
  const shifted = block.split('\n').map((line) => unit + line).join('\n');
  return {
    value: source.slice(0, start) + shifted + source.slice(end),
    selectionStart: start,
    selectionEnd: start + shifted.length,
  };
}

/** Shift+Tab — take one level off every touched line that has one. */
export function outdentSelection(source: string, from: number, to: number): TextEdit {
  const [start, end] = lineRange(source, from, to);
  const block = source.slice(start, end);

  let removedFirst = 0;
  const shifted = block
    .split('\n')
    .map((line, index) => {
      const match = /^( {1,2}|\t)/.exec(line);
      if (!match) return line;
      if (index === 0) removedFirst = match[0].length;
      return line.slice(match[0].length);
    })
    .join('\n');

  const delta = block.length - shifted.length;
  return {
    value: source.slice(0, start) + shifted + source.slice(end),
    selectionStart: Math.max(start, from - removedFirst),
    selectionEnd: Math.max(start, to - delta),
  };
}

/** Enter — carry the current line's indentation onto the new one. */
export function newlineWithIndent(source: string, from: number, to: number): TextEdit {
  const start = source.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
  const indent = /^[ \t]*/.exec(source.slice(start, from))?.[0] ?? '';
  const inserted = `\n${indent}`;
  return {
    value: source.slice(0, from) + inserted + source.slice(to),
    selectionStart: from + inserted.length,
    selectionEnd: from + inserted.length,
  };
}

/**
 * Ctrl+/ — comment the touched lines out, or bring them back.
 *
 * Wrapped as one `<!-- … -->` around the whole block rather than one per line,
 * because HTML comments do not nest and a block that already contains one would
 * otherwise be reopened half way down.
 */
export function toggleComment(source: string, from: number, to: number): TextEdit {
  const [start, end] = lineRange(source, from, to);
  const block = source.slice(start, end);
  const trimmed = block.trim();

  if (trimmed.startsWith('<!--') && trimmed.endsWith('-->')) {
    const inner = trimmed.slice(4, -3).replace(/^\s|\s$/g, '');
    const indent = /^[ \t]*/.exec(block)?.[0] ?? '';
    const value = source.slice(0, start) + indent + inner + source.slice(end);
    return {
      value,
      selectionStart: start,
      selectionEnd: start + indent.length + inner.length,
    };
  }

  const indent = /^[ \t]*/.exec(block)?.[0] ?? '';
  const commented = `${indent}<!-- ${block.slice(indent.length)} -->`;
  return {
    value: source.slice(0, start) + commented + source.slice(end),
    selectionStart: start,
    selectionEnd: start + commented.length,
  };
}

/** Alt+↑ / Alt+↓ — move the touched lines past their neighbour. */
export function moveLines(source: string, from: number, to: number, direction: -1 | 1): TextEdit {
  const [start, end] = lineRange(source, from, to);
  const block = source.slice(start, end);

  if (direction === -1) {
    if (start === 0) return { value: source, selectionStart: from, selectionEnd: to };
    const previousStart = source.lastIndexOf('\n', start - 2) + 1;
    const previous = source.slice(previousStart, start - 1);
    const value =
      source.slice(0, previousStart) + block + '\n' + previous + source.slice(end);
    const shift = start - previousStart;
    return { value, selectionStart: from - shift, selectionEnd: to - shift };
  }

  if (end >= source.length) return { value: source, selectionStart: from, selectionEnd: to };
  let nextEnd = source.indexOf('\n', end + 1);
  if (nextEnd === -1) nextEnd = source.length;
  const next = source.slice(end + 1, nextEnd);
  const value = source.slice(0, start) + next + '\n' + block + source.slice(nextEnd);
  const shift = next.length + 1;
  return { value, selectionStart: from + shift, selectionEnd: to + shift };
}

/** Ctrl+Shift+D — a copy of the touched lines, directly below them. */
export function duplicateLines(source: string, from: number, to: number): TextEdit {
  const [start, end] = lineRange(source, from, to);
  const block = source.slice(start, end);
  const value = `${source.slice(0, end)}\n${block}${source.slice(end)}`;
  const shift = block.length + 1;
  return { value, selectionStart: from + shift, selectionEnd: to + shift };
}
