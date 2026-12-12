import { format as formatDateFns, isValid, parse, parseISO } from 'date-fns';

import type { FillRule } from '@/features/templates/fill-rules';

/**
 * What a design says about the values printed inside one element.
 *
 * ── Why the markup carries this and not a settings screen ──────────────────
 * A school's form says PARENT'S NAME in capitals because that is how the form
 * has been printed for twenty years, and it says it in one cell of one table —
 * not about the field everywhere it appears. The same `father_name` is title
 * case in the declaration paragraph two inches below it. A per-field setting
 * cannot express that: it has one answer per field and the paper needs one
 * answer per PLACE.
 *
 * So the answer lives where the place is, in the design, on the element that
 * holds the token.
 *
 * ── Why attributes and not a filter in the token ───────────────────────────
 * `$!{father_name|upper}` is the familiar spelling and it is the expensive
 * one. The token pattern `[a-z0-9_]+` is matched by about a dozen regexes
 * across the merge engine, the fillable preview, the page splitter, the
 * unresolved-token check and the designer's own palette — every one of them
 * would have to learn the new grammar, and any one that did not would quietly
 * stop recognising a token it used to handle. An attribute is inert: it
 * survives the sanitiser, it is invisible in the WYSIWYG editor, the existing
 * regexes never see it, and CKEditor carries it through an edit untouched.
 *
 * It is also the idiom this codebase already chose — see `data-hide-if-empty`
 * in `merge.ts`, and the note there on why an attribute beat a directive.
 *
 * ── The vocabulary ─────────────────────────────────────────────────────────
 *     data-case="upper|lower|title|sentence"
 *     data-trim                  collapse runs of whitespace, strip the ends
 *     data-digits                keep digits only — Aadhaar, phone, UDISE
 *     data-date="dd/MM/yyyy"     re-format a date, in date-fns patterns
 *     data-fill="never|blank|always"     who may type on this line (0503)
 *     data-colour="#c00"         colour the value …
 *     data-colour-when="empty"   … always, or only when the test holds
 *
 * They nest. An attribute on a `<table>` governs every token in it; one on a
 * `<td>` inside it wins for that cell, field by field, so a form can say "this
 * table in capitals, except the email".
 */

export type TextCase = 'upper' | 'lower' | 'title' | 'sentence';

/** When a colour applies. Absent means always. */
export type ColourTest =
  | { kind: 'always' }
  | { kind: 'empty' }
  | { kind: 'filled' }
  | { kind: 'lt'; value: number }
  | { kind: 'gt'; value: number }
  | { kind: 'is'; value: string };

export interface FieldFormat {
  case?: TextCase;
  trim?: boolean;
  digits?: boolean;
  /** A date-fns pattern — `dd/MM/yyyy`, `d MMMM yyyy`. */
  date?: string;
  fill?: FillRule;
  colour?: string;
  colourWhen?: ColourTest;
}

/** One stretch of the markup, and what it says about the values inside it. */
export interface FormatRange {
  /** First character AFTER the opening tag. */
  start: number;
  /** First character of the closing tag. */
  end: number;
  format: FieldFormat;
}

const TAG = /<(\/?)([a-z][a-z0-9-]*)\b([^>]*)>/gi;

/**
 * Elements that never close, so nothing can be "inside" them.
 *
 * An attribute on one of these cannot govern a token — there is no content to
 * govern — and treating it as an open tag would leave a range on the stack
 * that swallows the whole rest of the document. That is not a hypothetical: a
 * `<br>` between two table rows would put every cell below it in capitals.
 */
const VOID = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

const CASES = new Set<TextCase>(['upper', 'lower', 'title', 'sentence']);
const FILLS = new Set<FillRule>(['never', 'blank', 'always']);

/** `data-case="upper"` or `data-case=upper` or a bare `data-trim`. */
function attr(attrs: string, name: string): string | null {
  const quoted = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"|\\b${name}\\s*=\\s*'([^']*)'`, 'i').exec(attrs);
  if (quoted) return (quoted[1] ?? quoted[2] ?? '').trim();

  const bare = new RegExp(`\\b${name}\\s*=\\s*([^\\s>]+)`, 'i').exec(attrs);
  if (bare) return bare[1].trim();

  // Present with no value — `data-trim`, the HTML spelling of true.
  return new RegExp(`\\b${name}\\b`, 'i').test(attrs) ? '' : null;
}

function parseColourWhen(raw: string | null): ColourTest | undefined {
  if (raw === null) return undefined;

  const value = raw.trim().toLowerCase();
  if (value === '' || value === 'always') return { kind: 'always' };
  if (value === 'empty') return { kind: 'empty' };
  if (value === 'filled') return { kind: 'filled' };

  const compared = /^(lt|gt|is)\s*:\s*(.+)$/i.exec(value);
  if (!compared) return { kind: 'always' };

  if (compared[1] === 'is') return { kind: 'is', value: compared[2].trim() };

  const number = Number(compared[2]);
  /* A threshold that is not a number would compare every value against NaN,
     which is false for everything — a rule that silently never fires. Treated
     as no test at all, so the colour applies and somebody sees it. */
  return Number.isFinite(number)
    ? { kind: compared[1] === 'lt' ? 'lt' : 'gt', value: number }
    : { kind: 'always' };
}

/** What one opening tag declares. Null when it declares nothing. */
function parseFormat(attrs: string): FieldFormat | null {
  const format: FieldFormat = {};

  const textCase = attr(attrs, 'data-case');
  if (textCase && CASES.has(textCase.toLowerCase() as TextCase)) {
    format.case = textCase.toLowerCase() as TextCase;
  }

  if (attr(attrs, 'data-trim') !== null) format.trim = true;
  if (attr(attrs, 'data-digits') !== null) format.digits = true;

  const date = attr(attrs, 'data-date');
  if (date) format.date = date;

  const fill = attr(attrs, 'data-fill');
  if (fill && FILLS.has(fill.toLowerCase() as FillRule)) format.fill = fill.toLowerCase() as FillRule;

  const colour = attr(attrs, 'data-colour') ?? attr(attrs, 'data-color');
  if (colour) {
    format.colour = colour;
    format.colourWhen = parseColourWhen(attr(attrs, 'data-colour-when') ?? attr(attrs, 'data-color-when'));
  }

  return Object.keys(format).length > 0 ? format : null;
}

/**
 * Every formatted stretch of a design, with where it starts and ends.
 *
 * A tag scan with a stack rather than a parse: this runs on the server, in the
 * print path, where there is no DOM — and the merge engine is a string
 * substitution, so what the callers need is OFFSETS, which a DOM would have to
 * be re-serialised to give back.
 */
export function formatRanges(html: string): FormatRange[] {
  if (!html.includes('data-')) return [];

  const ranges: FormatRange[] = [];
  const open: { name: string; format: FieldFormat | null; start: number }[] = [];

  TAG.lastIndex = 0;
  for (let tag = TAG.exec(html); tag !== null; tag = TAG.exec(html)) {
    const closing = tag[1] === '/';
    const name = tag[2].toLowerCase();
    const attrs = tag[3] ?? '';

    if (closing) {
      /* Unwind to the matching open. Markup this loose is normal — a school's
         design is typed by hand and edited in two views — and an unmatched
         close must not throw away the stack. */
      for (let at = open.length - 1; at >= 0; at -= 1) {
        if (open[at].name !== name) continue;
        for (let unwind = open.length - 1; unwind >= at; unwind -= 1) {
          const entry = open[unwind];
          if (entry.format) ranges.push({ start: entry.start, end: tag.index, format: entry.format });
        }
        open.length = at;
        break;
      }
      continue;
    }

    if (VOID.has(name) || attrs.trimEnd().endsWith('/')) continue;

    open.push({ name, format: parseFormat(attrs), start: tag.index + tag[0].length });
  }

  // Anything still open runs to the end of the document, which is what the
  // browser does with it too.
  for (const entry of open) {
    if (entry.format) ranges.push({ start: entry.start, end: html.length, format: entry.format });
  }

  /*
    Sorted by start ONCE, here, because `formatAt` runs once per token on a
    card and used to filter-and-sort the whole array each time — quadratic in
    card size, inside a render the block designer runs on every pause. Outer
    elements open earlier, so ascending start is also the merge order formatAt
    needs: outer first, inner overwriting.
  */
  return ranges.sort((a, b) => a.start - b.start);
}

/**
 * What applies at one point in the markup — every enclosing rule, outer first.
 *
 * Merged rather than "innermost wins", so a `<table data-case="upper">` keeps
 * governing the cells that only declare a colour. Inner declarations overwrite
 * the same key, which is what lets one cell opt out of the table's case.
 */
export function formatAt(ranges: FormatRange[], offset: number): FieldFormat {
  if (ranges.length === 0) return {};

  // `formatRanges` hands these over sorted by start, so everything that can
  // enclose this offset sits before the first range that starts past it —
  // one early-breaking pass instead of a filter and a sort per token.
  let merged: FieldFormat | null = null;
  for (const range of ranges) {
    if (range.start > offset) break;
    if (offset >= range.end) continue;
    merged = { ...(merged ?? {}), ...range.format };
  }
  return merged ?? {};
}

/** `RAJEEV KUMAR` from `rajeev kumar`, and the other three. */
function recase(value: string, how: TextCase): string {
  switch (how) {
    case 'upper':
      return value.toUpperCase();
    case 'lower':
      return value.toLowerCase();
    case 'sentence': {
      const lower = value.toLowerCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    }
    default:
      /* Word by word, on the separators a name actually uses. `O'Brien` and
         `Ram-Kumar` keep their second capital, which is the whole reason this
         is not a `split(' ')`. */
      return value
        .toLowerCase()
        .replace(/(^|[\s'’\-.])([a-z])/g, (_match, lead: string, letter: string) => lead + letter.toUpperCase());
  }
}

/**
 * The spellings a date can already be in by the time it reaches here.
 *
 * Values are formatted for display BEFORE the merge runs — `formatDate` turns
 * a column into `23 Sep 2026` — so a design asking for `dd/MM/yyyy` is handed
 * a string, not a date. ISO is what a custom field stores and what the portal
 * passes through; the display spelling is what everything else arrives as.
 */
const DATE_SPELLINGS = ['yyyy-MM-dd', 'dd MMM yyyy', 'dd/MM/yyyy', 'd MMMM yyyy'];

function redate(value: string, pattern: string): string {
  const iso = parseISO(value);
  const parsed = isValid(iso)
    ? iso
    : DATE_SPELLINGS.map((spelling) => parse(value, spelling, new Date())).find(isValid);

  if (!parsed) return value;

  try {
    return formatDateFns(parsed, pattern);
  } catch {
    /* An invalid pattern is the school's typo, and a date that prints as it
       was is recoverable. Throwing here would take the whole document down. */
    return value;
  }
}

/** The value as this place in the design wants it printed. */
export function applyFormat(value: string, format: FieldFormat): string {
  if (!value) return value;

  let out = value;
  if (format.trim) out = out.replace(/\s+/g, ' ').trim();
  if (format.digits) out = out.replace(/\D+/g, '');
  if (format.date) out = redate(out, format.date);
  if (format.case) out = recase(out, format.case);

  return out;
}

/** Whether a colour rule fires for this value. */
export function colourApplies(value: string, test: ColourTest | undefined): boolean {
  switch (test?.kind) {
    case 'empty':
      return value.trim() === '';
    case 'filled':
      return value.trim() !== '';
    case 'lt': {
      const number = Number(value.replace(/[^\d.-]/g, ''));
      return Number.isFinite(number) && number < test.value;
    }
    case 'gt': {
      const number = Number(value.replace(/[^\d.-]/g, ''));
      return Number.isFinite(number) && number > test.value;
    }
    case 'is':
      return value.trim().toLowerCase() === test.value.toLowerCase();
    default:
      return true;
  }
}

/** A CSS colour the sanitiser and a printer will both accept, or null. */
export function safeColour(colour: string | undefined): string | null {
  if (!colour) return null;
  const value = colour.trim();
  /* Named colours, `#abc`, `#aabbcc`, and `rgb()` — and nothing containing a
     quote, a semicolon or a bracket that could close the style attribute and
     open something else. */
  return /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d\s.,%]+\))$/i.test(value) ? value : null;
}
