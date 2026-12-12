import { escapeMergeValue } from '@/features/templates/escape';

/**
 * `#if`, `#else`, `#end`, `#set`, `#foreach` — the Velocity directives.
 *
 * ── The objection this design has to answer ─────────────────────────────────
 * `merge.ts` rejected block markers for the repeating-row problem, and the
 * reasoning was not a preference: CKEditor owns the table structure, so a
 * paste, an undo or a dragged column can leave an opener in one row and its
 * closer three rows below, or inside a `<p>` the author cannot see. "A template
 * that renders correctly on Tuesday and drops half a receipt on Wednesday is
 * worse than one that never repeated at all."
 *
 * That objection is about a specific failure — SILENT TRUNCATION — and it is
 * answered here rather than argued with:
 *
 *   1. Markers that do not balance render as ORDINARY TEXT. The document
 *      prints in full, with `#if($!x)` visible in the middle of it. A designer
 *      meets the problem the same way they meet an unresolved `{{token}}`:
 *      by looking at the page. Nothing is ever dropped for being unbalanced.
 *   2. `checkDirectives` reports the imbalance in the editor and again on
 *      save, so drift is caught before anybody prints.
 *   3. The repeating TABLE ROW is still `expandRows`'s job. Its rule — a `<tr>`
 *      mentioning `{{line_…}}` repeats — needs no opener and no closer and
 *      survives being dragged, which is exactly what `#foreach` cannot promise
 *      inside a table. `#foreach` is here for the collections that are not
 *      table rows, and the starter designs keep using the row rule.
 *
 * ── Scope ───────────────────────────────────────────────────────────────────
 * The pass runs FIRST, over the whole document, before rows expand and before
 * any `{{token}}` is substituted. So `#if` sees document-wide values, and a
 * conditional that has to be decided per repeated row is `data-hide-if-empty`'s
 * job, not this one. `#foreach` carries its own per-iteration scope.
 */

/** How deep directives may nest. Beyond this a design is not a design. */
const MAX_DEPTH = 8;

/** How many times one `#foreach` may run. A class list is hundreds, not this. */
const MAX_ITERATIONS = 1000;

/** Rows a `#foreach` iterates — the same shape `RowGroups` already uses. */
export type DirectiveGroups = Record<string, Record<string, string>[]>;

/* -------------------------------------------------------------------------- */
/* Scanning                                                                   */
/* -------------------------------------------------------------------------- */

type Kind = 'if' | 'elseif' | 'else' | 'end' | 'set' | 'foreach';

interface Token {
  kind: Kind;
  /** What was inside the parentheses, untrimmed. `else` and `end` have none. */
  arg: string;
  start: number;
  end: number;
}

const TAKES_ARG: Record<Kind, boolean> = {
  if: true, elseif: true, foreach: true, set: true, else: false, end: false,
};

/**
 * A directive that is the only thing in its paragraph takes the paragraph with
 * it.
 *
 * CKEditor wraps a line the author typed on its own in `<p>…</p>`. Removing
 * just the directive would leave an empty paragraph behind — a blank line down
 * the middle of a certificate for every condition in it, which on an A5
 * bonafide is the difference between fitting on the page and not.
 */
function unwrapParagraphs(html: string): string {
  /*
    Only when the paragraph holds a directive and NOTHING ELSE. An earlier
    version matched any paragraph that started with one, which quietly stripped
    the `<p>` from `<p>#if($x)Name: $!name#end</p>` — a whole line of a letter
    losing its own paragraph because it happened to begin with a condition.
  */
  return html.replace(
    /<(p|div)\b[^>]*>\s*(#\{?(?:if|elseif|foreach|set)\}?\s*\([^()<]*\)|#\{?(?:else|end)\}?)\s*<\/\1>/gi,
    (_match, _tag, directive: string) => directive,
  );
}

/**
 * Undo the sanitiser, inside a directive's argument only.
 *
 * ── Why this is not optional ────────────────────────────────────────────────
 * Every template is sanitised before it is rendered, and `sanitize-html`
 * escapes text content — so `#if($pc > 90 && $x < 5)` is stored, and arrives
 * here, as `#if($pc &gt; 90 &amp;&amp; $x &lt; 5)`. Without this, EVERY
 * comparison and every `&&` in the product fails to parse, the whole document
 * falls back to rendering its directives as text, and the cause is three
 * layers away from the symptom.
 *
 * Scoped to the argument, never to the body: the body is markup, and decoding
 * entities there would turn a `&lt;` the author deliberately wrote into a real
 * tag — which is the sanitiser undone for real.
 *
 * `&amp;` is decoded LAST so `&amp;lt;` becomes the text `&lt;` rather than a
 * `<`.
 */
function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&');
}

/** Read a parenthesised argument starting at `open`, honouring nesting. */
function readArg(html: string, open: number): { arg: string; end: number } | null {
  if (html[open] !== '(') return null;
  let depth = 0;
  let quote: string | null = null;

  for (let i = open; i < html.length; i += 1) {
    const char = html[i];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return { arg: html.slice(open + 1, i), end: i + 1 };
    }
  }
  return null;
}

function scan(html: string): Token[] {
  const tokens: Token[] = [];
  /*
    `#{else}` as well as `#else`. The braced form is how Velocity ends a
    directive name that runs straight into following text — `#{else}none` — and
    a school's existing templates use it for exactly that. Without it the
    scanner reads `#elsenone` as no directive at all and the branch silently
    never fires.
  */
  const pattern = /#(?:\{(if|elseif|else|end|set|foreach)\}|(if|elseif|else|end|set|foreach)\b)/gi;
  let match = pattern.exec(html);

  while (match) {
    const kind = (match[1] ?? match[2]).toLowerCase() as Kind;
    const start = match.index;

    if (!TAKES_ARG[kind]) {
      tokens.push({ kind, arg: '', start, end: start + match[0].length });
      pattern.lastIndex = start + match[0].length;
    } else {
      // Velocity tolerates a space before the bracket: `#if ($x)`.
      let cursor = start + match[0].length;
      while (html[cursor] === ' ' || html[cursor] === '\t') cursor += 1;
      const read = readArg(html, cursor);
      /*
        `#iffy` and a stray `#end` in prose are not directives. A keyword that
        needs an argument and has none is left alone rather than guessed at —
        the alternative is a word in a sentence silently eating the rest of a
        certificate.
      */
      if (!read) {
        pattern.lastIndex = start + match[0].length;
        match = pattern.exec(html);
        continue;
      }
      tokens.push({ kind, arg: decodeEntities(read.arg), start, end: read.end });
      pattern.lastIndex = read.end;
    }
    match = pattern.exec(html);
  }

  return tokens;
}

/* -------------------------------------------------------------------------- */
/* Expressions                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A value inside a directive. Everything in a template context is a string, so
 * this is a string too — comparisons decide for themselves whether to read the
 * two sides as numbers.
 */
type Value = string;

type Lookup = (name: string) => string | undefined;

/**
 * Truth, defined the way the rest of this engine already defines "has a value".
 *
 * Empty or whitespace is false; anything else is true — including `"0"`. That
 * is deliberately NOT Velocity's rule for a numeric zero, and it is the rule
 * `data-hide-if-empty` has always used for the same question. A card asking
 * `#if($!atd_ad)` is asking "is there an absent-days figure to print", and a
 * child with none absent has a figure: nought. The other question has an
 * operator — `#if($!atd_ad > 0)`.
 */
function truthy(value: Value | undefined): boolean {
  if (value === undefined) return false;
  const trimmed = value.trim();
  return trimmed !== '' && trimmed.toLowerCase() !== 'false';
}

const NUMERIC = /^-?\d+(\.\d+)?$/;

/**
 * The number inside a value that was formatted for a person to read.
 *
 * ── Why this is not over-engineering ────────────────────────────────────────
 * This context does not hold bare numbers. A percentage is built as
 * `${percent.toFixed(2)}%`, so `exam_percentage` is `"84.57%"`; money is
 * grouped, so an amount is `"6,500.00"`. Compared strictly, NONE of them is
 * numeric — so `#if($!exam_percentage > 50)` was false for a child who scored
 * 84.57, and a report card banding on it printed the wrong band with no error
 * anywhere. Found by rendering one in the running app.
 *
 * Strips only what a formatter adds — the percent sign, digit grouping, a
 * currency symbol, surrounding space. Anything still not a number stays not a
 * number: `"AB"` does not become comparable by losing a comma it never had.
 */
function toNumber(value: string): number | null {
  const bare = value.trim().replace(/[\s,₹$]/g, '').replace(/%$/, '');
  return NUMERIC.test(bare) ? Number(bare) : null;
}

function compare(left: Value, right: Value, op: string): boolean {
  const a = left.trim();
  const b = right.trim();

  /*
    Equality stays an EXACT string match unless both sides are plainly numeric.
    `#if($!grade == "A")` must not start being clever, and a school comparing
    two formatted strings means the strings. Ordering is different: `>` is only
    ever a numeric question, so it is worth reading through the formatting.
  */
  if (op === '==') return NUMERIC.test(a) && NUMERIC.test(b) ? Number(a) === Number(b) : a === b;
  if (op === '!=') return NUMERIC.test(a) && NUMERIC.test(b) ? Number(a) !== Number(b) : a !== b;

  const x = toNumber(a);
  const y = toNumber(b);
  // An ordering question about something that is not a number has no true
  // answer. False, rather than a string comparison that would rank "10" below
  // "9" and silently mis-band a report card.
  if (x === null || y === null) return false;
  if (op === '>') return x > y;
  if (op === '<') return x < y;
  if (op === '>=') return x >= y;
  return x <= y;
}

/**
 * A recursive-descent reader for the expression grammar, and nothing more.
 *
 *     or   := and ( '||' and )*
 *     and  := not ( '&&' not )*
 *     not  := '!' not | cmp
 *     cmp  := term ( ('=='|'!='|'>='|'<='|'>'|'<') term )?
 *     term := '(' or ')' | reference | quoted | number | true | false
 *
 * Hand-written on purpose. `new Function` or any other route through the JS
 * evaluator would give whoever can edit a template arbitrary code execution on
 * the server that renders it — the same hole `sanitize-template` exists to
 * close on the client, reopened on the other side.
 */
class Expression {
  private pos = 0;
  private readonly src: string;
  private readonly lookup: Lookup;

  /* Written out rather than declared as parameter properties: the CI guards run
     these modules through Node's strip-only TypeScript mode, which cannot
     rewrite `constructor(private x)` into an assignment. */
  constructor(src: string, lookup: Lookup) {
    this.src = src;
    this.lookup = lookup;
  }

  static evaluate(src: string, lookup: Lookup): boolean {
    const parser = new Expression(src, lookup);
    const value = parser.or();
    parser.ws();
    // Trailing rubbish means the author wrote something this grammar does not
    // cover. False, and `checkDirectives` says so — better than a condition
    // that half-parsed into an accidental truth.
    if (parser.pos < parser.src.length) throw new SyntaxError(`cannot read “${src.trim()}”`);
    return truthy(value);
  }

  /** For `#set`, where the result is the value rather than its truth. */
  static value(src: string, lookup: Lookup): Value {
    const parser = new Expression(src, lookup);
    const value = parser.or();
    parser.ws();
    if (parser.pos < parser.src.length) throw new SyntaxError(`cannot read “${src.trim()}”`);
    return value;
  }

  private ws() {
    while (this.pos < this.src.length && /\s/.test(this.src[this.pos])) this.pos += 1;
  }

  private eat(text: string): boolean {
    this.ws();
    if (this.src.startsWith(text, this.pos)) {
      this.pos += text.length;
      return true;
    }
    return false;
  }

  private or(): Value {
    let left = this.and();
    while (this.eat('||')) {
      const right = this.and();
      left = truthy(left) || truthy(right) ? 'true' : '';
    }
    return left;
  }

  private and(): Value {
    let left = this.not();
    while (this.eat('&&')) {
      const right = this.not();
      left = truthy(left) && truthy(right) ? 'true' : '';
    }
    return left;
  }

  private not(): Value {
    if (this.eat('!')) return truthy(this.not()) ? '' : 'true';
    return this.cmp();
  }

  private cmp(): Value {
    const left = this.add();
    for (const op of ['==', '!=', '>=', '<=', '>', '<']) {
      if (this.eat(op)) return compare(left, this.add(), op) ? 'true' : '';
    }
    return left;
  }

  /**
   * `+` — string joining, and arithmetic when both sides are numbers.
   *
   * Real templates open with lines like
   * `#set($logo = "$!nextPrintPath" + "images/cbse-logo.png")`, building a URL
   * out of a path the engine supplies and a filename the school types. Without
   * this the expression could not be read, and because an unreadable directive
   * makes the whole pass give up, ONE such line at the top of a card printed
   * every `#if` in the rest of it as raw text.
   *
   * Both-numeric adds rather than concatenates, so `#set($t = $a + $b)` over
   * two marks is a total and not "7488".
   */
  private add(): Value {
    let left = this.term();
    while (this.eat('+')) {
      const right = this.term();
      const a = toNumber(left);
      const b = toNumber(right);
      left = a !== null && b !== null ? String(a + b) : `${left}${right}`;
    }
    return left;
  }

  private term(): Value {
    this.ws();
    if (this.eat('(')) {
      const inner = this.or();
      if (!this.eat(')')) throw new SyntaxError('missing )');
      return inner;
    }

    const rest = this.src.slice(this.pos);

    // A reference: $name, $!name, ${name}, $!{name}, $row.field
    const reference = /^\$!?\{?([a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?)\}?/i.exec(rest);
    if (reference) {
      this.pos += reference[0].length;
      return this.lookup(reference[1].toLowerCase()) ?? '';
    }

    const quoted = /^"([^"]*)"|^'([^']*)'/.exec(rest);
    if (quoted) {
      this.pos += quoted[0].length;
      /*
        A DOUBLE-quoted string interpolates its references; a single-quoted one
        is literal. That is Velocity's rule, and it is the whole point of the
        line real cards open with:

            #set($logo = "$!nextPrintPath" + "images/cbse-logo.png")

        Without interpolation that built the literal text `$!nextPrintPath…`
        and the card's crest became a broken image — the directive having
        apparently worked, which is the worst way for it to fail.
      */
      if (quoted[1] !== undefined) {
        return quoted[1].replace(/\$!?\{?([a-z][a-z0-9_]*)\}?/gi, (_match, name: string) =>
          this.lookup(name.toLowerCase()) ?? '',
        );
      }
      return quoted[2] ?? '';
    }

    const number = /^-?\d+(\.\d+)?/.exec(rest);
    if (number) {
      this.pos += number[0].length;
      return number[0];
    }

    const word = /^(true|false)\b/i.exec(rest);
    if (word) {
      this.pos += word[0].length;
      return word[1].toLowerCase() === 'true' ? 'true' : '';
    }

    throw new SyntaxError(`cannot read “${rest.slice(0, 24)}”`);
  }
}

/* -------------------------------------------------------------------------- */
/* Rendering                                                                   */
/* -------------------------------------------------------------------------- */

const FOREACH = /^\s*\$!?\{?([a-z][a-z0-9_]*)\}?\s+in\s+\$!?\{?([a-z][a-z0-9_]*)\}?\s*$/i;
const SET = /^\s*\$!?\{?([a-z][a-z0-9_]*)\}?\s*=\s*([\s\S]+)$/i;

/**
 * Resolve the directives in a document.
 *
 * Returns the html UNCHANGED when the markers do not balance or an expression
 * cannot be read — see the header. Never throws, because it is on every print
 * path in the product and a certificate that will not print is worse than a
 * certificate with `#if($!x)` written across it.
 */
export function renderDirectives(
  html: string,
  values: Record<string, string>,
  groups: DirectiveGroups = {},
): string {
  return renderDirectivesWithScope(html, values, groups).html;
}

/**
 * The same pass, also handing back what `#set` defined.
 *
 * ── Why the values have to come back out ────────────────────────────────────
 * `#set($logo = …)` is written at the top of a card and read much further down
 * as `<img src="$!logo">`. The assignment lives in this pass's own scope and
 * the READ is resolved by `renderTemplate`, which only knows the document's
 * values — so every `#set` was being made and then thrown away, and every
 * reference to one printed nothing. A `#set` that cannot be read is not a
 * feature, it is a line the designer writes and watches do nothing.
 *
 * Returned rather than substituted here: `renderTemplate` already escapes,
 * already resolves both spellings and already knows the alias rules, and a
 * second substitution pass in this file would be a second set of those rules
 * to keep in step.
 */
export function renderDirectivesWithScope(
  html: string,
  values: Record<string, string>,
  groups: DirectiveGroups = {},
): { html: string; locals: Record<string, string> } {
  if (!/#\{?(?:if|else|end|set|foreach)\b/i.test(html)) return { html, locals: {} };

  try {
    const source = unwrapParagraphs(html);
    const tokens = scan(source);
    if (tokens.length === 0) return { html, locals: {} };

    const local: Record<string, string> = {};
    const scopes: Record<string, string>[] = [];

    const lookup: Lookup = (name) => {
      const [head, field] = name.split('.');
      if (field !== undefined) {
        for (let i = scopes.length - 1; i >= 0; i -= 1) {
          const row = scopes[i];
          if (row.__name !== head) continue;
          return row[`${row.__group}_${field}`] ?? row[field];
        }
        return undefined;
      }
      for (let i = scopes.length - 1; i >= 0; i -= 1) {
        if (scopes[i][name] !== undefined) return scopes[i][name];
      }
      return local[name] ?? values[name];
    };

    /**
     * Walk the token list, emitting text and consuming blocks.
     *
     * `emit` is false inside a branch that did not win — the block is still
     * PARSED so that its `#end` is matched, but nothing it contains is written.
     * That is what lets an `#if` inside a losing `#else` branch balance
     * correctly instead of leaking its `#end` to the outer block.
     */
    let index = 0;
    let cursor = 0;

    function body(emit: boolean, depth: number, stopAt: Kind[]): string {
      if (depth > MAX_DEPTH) throw new RangeError('directives nested too deeply');
      let out = '';

      while (index < tokens.length) {
        const token = tokens[index];
        if (emit) out += source.slice(cursor, token.start);
        cursor = token.end;

        if (stopAt.includes(token.kind)) return out;
        index += 1;

        if (token.kind === 'end' || token.kind === 'else' || token.kind === 'elseif') {
          // Reached only when unbalanced — a closer with nothing open.
          throw new SyntaxError(`#${token.kind} with no #if or #foreach open`);
        }

        if (token.kind === 'set') {
          const parts = SET.exec(token.arg);
          if (!parts) throw new SyntaxError(`cannot read #set(${token.arg.trim()})`);
          if (emit) local[parts[1].toLowerCase()] = Expression.value(parts[2], lookup);
          continue;
        }

        if (token.kind === 'if') {
          out += ifBlock(emit, depth, token);
          continue;
        }

        out += forEachBlock(emit, depth, token);
      }

      if (stopAt.length > 0) throw new SyntaxError('a block was opened and never closed by #end');
      if (emit) out += source.slice(cursor);
      return out;
    }

    function closer(): Token {
      const token = tokens[index];
      if (!token) throw new SyntaxError('a block was opened and never closed by #end');
      index += 1;
      cursor = token.end;
      return token;
    }

    function ifBlock(emit: boolean, depth: number, token: Token): string {
      let taken = emit && Expression.evaluate(token.arg, lookup);
      let out = body(taken, depth + 1, ['elseif', 'else', 'end']);
      let decided = taken;

      for (;;) {
        const next = closer();
        if (next.kind === 'end') return out;

        if (next.kind === 'elseif') {
          taken = emit && !decided && Expression.evaluate(next.arg, lookup);
        } else {
          taken = emit && !decided;
        }
        decided = decided || taken;
        out += body(taken, depth + 1, ['elseif', 'else', 'end']);
      }
    }

    function forEachBlock(emit: boolean, depth: number, token: Token): string {
      const parts = FOREACH.exec(token.arg);
      if (!parts) throw new SyntaxError(`cannot read #foreach(${token.arg.trim()})`);

      const name = parts[1].toLowerCase();
      const group = parts[2].toLowerCase();
      const rows = groups[group] ?? [];
      if (rows.length > MAX_ITERATIONS) throw new RangeError(`#foreach over ${rows.length} rows`);

      /*
        The body is read ONCE, with nothing emitted, to find its `#end` and
        leave the cursor past it. Re-reading it per row would mean re-scanning
        the token list, and a nested `#foreach` would consume its parent's
        `#end` on the second lap.
      */
      const openIndex = index;
      const openCursor = cursor;
      body(false, depth + 1, ['end']);
      const closeIndex = index;
      closer();

      if (!emit || rows.length === 0) return '';

      let out = '';
      for (const [position, row] of rows.entries()) {
        index = openIndex;
        cursor = openCursor;
        scopes.push({
          ...row,
          __name: name,
          __group: group,
          velocitycount: String(position + 1),
          velocityhasnext: position + 1 < rows.length ? 'true' : '',
        });
        out += substituteRow(body(true, depth + 1, ['end']), name, group, row, position, rows.length);
        scopes.pop();
      }

      /*
        Each lap left the cursor AT the `#end` rather than past it, because
        `body` stops without consuming its terminator. Consume it once, so the
        text after the loop is emitted exactly once however many rows there
        were — including none.
      */
      index = closeIndex;
      closer();
      return out;
    }

    /**
     * `$row.field` inside the body, written out for this row.
     *
     * Done here rather than left to `renderTemplate`'s later pass because the
     * later pass only knows document-wide values — by then this row is gone.
     * `$row.field` reads `<group>_<field>` first so a receipt line written as
     * `$line.particular` finds `line_particular`, which is what the row
     * actually holds.
     */
    function substituteRow(
      out: string,
      name: string,
      group: string,
      row: Record<string, string>,
      position: number,
      total: number,
    ): string {
      const pattern = new RegExp(`\\$!?\\{?${name}\\.([a-z][a-z0-9_]*)\\}?`, 'gi');
      return out
        .replace(pattern, (match, field: string) => {
          const key = field.toLowerCase();
          const value = row[`${group}_${key}`] ?? row[key];
          return value === undefined ? match : escapeMergeValue(value);
        })
        .replace(/\$!?\{?velocityCount\}?/gi, String(position + 1))
        .replace(/\$!?\{?velocityHasNext\}?/gi, position + 1 < total ? 'true' : '');
    }

    return { html: dropEmptiedParagraphs(body(true, 0, [])), locals: local };
  } catch {
    /*
      Unbalanced, unreadable, too deep or too long. The document is returned
      exactly as written, so it prints in full with its directives showing —
      the failure a designer can see and `checkDirectives` can name. Nothing is
      ever silently dropped.
    */
    return { html, locals: {} };
  }
}

/**
 * A paragraph a condition emptied is a blank line nobody asked for.
 *
 * `<p>#if($!blood_group)Blood group: $!blood_group#end</p>` is how a designer
 * naturally writes an optional line, and for a child with no blood group
 * recorded it leaves `<p></p>` — a blank line down the certificate for every
 * optional field on it. On an A5 bonafide that is the difference between
 * fitting on the page and not. `expandRows` already takes this view of an empty
 * repeating row: "an empty ruled row is a bug that looks like a design".
 *
 * Only a TRULY empty paragraph goes. A deliberate blank line is `<p>&nbsp;</p>`
 * — which is what CKEditor writes when somebody presses Enter twice — and it
 * survives, because it still has something in it.
 */
function dropEmptiedParagraphs(html: string): string {
  /*
    `[^\S\u00A0]` is "whitespace, but not a non-breaking space". It has to be
    written the long way round because the sanitiser DECODES `&nbsp;` to the
    U+00A0 character, and `\s` matches that — so the obvious `\s*` deleted the
    deliberate blank lines this rule promises to keep.
  */
  return html.replace(/<(p|div)\b[^>]*>[^\S\u00A0]*<\/\1>/gi, '');
}

/**
 * What is wrong with a design's directives, in words a designer can act on.
 *
 * Runs in the editor and again on save. This is the half of the answer the
 * page cannot give: a document whose markers do not balance prints its
 * directives as text, which is visible, but does not say WHICH marker is
 * missing in a certificate with nine of them.
 */
export function checkDirectives(html: string): string[] {
  if (!/#\{?(?:if|else|end|set|foreach)\b/i.test(html)) return [];

  const tokens = scan(unwrapParagraphs(html));
  if (tokens.length === 0) return [];

  const problems: string[] = [];
  const open: Kind[] = [];

  for (const token of tokens) {
    if (token.kind === 'if' || token.kind === 'foreach') {
      open.push(token.kind);
      if (open.length > MAX_DEPTH) problems.push(`Directives are nested more than ${MAX_DEPTH} deep.`);
    } else if (token.kind === 'end') {
      if (open.length === 0) problems.push('An #end has no #if or #foreach to close.');
      else open.pop();
    } else if (token.kind === 'else' || token.kind === 'elseif') {
      if (open[open.length - 1] !== 'if') problems.push(`An #${token.kind} is not inside an #if.`);
    }

    if (token.kind === 'foreach' && !FOREACH.test(token.arg)) {
      problems.push(`#foreach(${token.arg.trim()}) — expected #foreach($row in $group).`);
    }
    if (token.kind === 'set') {
      const parts = SET.exec(token.arg);
      if (!parts) {
        problems.push(`#set(${token.arg.trim()}) — expected #set($name = value).`);
      } else {
        /*
          The VALUE, not just the shape. Checking only `$name = something` let
          `#set($x = "a" + "b")` through as valid while the renderer threw on it
          and abandoned every directive in the document — a check that says
          "fine" about the thing that breaks the page is worse than no check.
        */
        try {
          Expression.value(parts[2], () => '');
        } catch (error) {
          problems.push(`#set(${token.arg.trim()}) — ${(error as Error).message}`);
        }
      }
    }
    if (token.kind === 'if' || token.kind === 'elseif') {
      try {
        Expression.evaluate(token.arg, () => '');
      } catch (error) {
        problems.push(`#${token.kind}(${token.arg.trim()}) — ${(error as Error).message}`);
      }
    }
  }

  for (const kind of open) problems.push(`An #${kind} was opened and never closed by #end.`);

  return [...new Set(problems)];
}
