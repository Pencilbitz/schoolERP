/**
 * The gaps a template leaves for the sender to fill.
 *
 * Two kinds, and both would otherwise reach a parent as braces:
 *
 *  - A `{#var#}` blank (or a typed one: `{#numeric#}`, `{#url#}`). Wording
 *    written for SMS before it was withdrawn still carries them, in old
 *    templates and drafts, and four hundred families would read
 *    "Dear Parent, {#var#} is due".
 *
 *  - A `{{token}}` this composer cannot answer. `personalise` substitutes the
 *    tokens in its own table and leaves any other verbatim, and the templates
 *    written for automatic alerts use ones only their own event can supply —
 *    `{{amount}}`, `{{due_date}}`. Picked in the composer, those go out as
 *    typed.
 *
 * Pure text in, positions out, so the composer and the server's send path can
 * ask the same question of the same words.
 */

/**
 * Both kinds in one pass, so a template mixing them is filled in reading order.
 *
 * The token half is `personalise`'s own pattern, so anything this calls a
 * token is exactly what the send would have tried to substitute.
 */
const BLANK = /\{#[^{}#\n]{0,40}#\}|\{\{\s*([a-z_]+)\s*\}\}/gi;
const DLT_ONLY = /\{#[^{}#\n]{0,40}#\}/g;

export type Blank = {
  /** Which of the two fields it sits in. Both are personalised on the way out. */
  field: 'title' | 'body';
  start: number;
  end: number;
  /** The blank as written — `{#var#}` or `{{amount}}`. */
  text: string;
  kind: 'dlt' | 'token';
};

/**
 * Every blank in `text`, in order.
 *
 * `known` is the set of token names `personalise` fills, lower-cased and
 * without braces. Those are not blanks: they are the answers.
 */
export function findBlanks(
  text: string,
  field: Blank['field'],
  known: ReadonlySet<string>,
): Blank[] {
  const found: Blank[] = [];
  for (const match of text.matchAll(BLANK)) {
    const token = match[1];
    if (token && known.has(token.toLowerCase())) continue;
    const start = match.index ?? 0;
    found.push({
      field,
      start,
      end: start + match[0].length,
      text: match[0],
      kind: token ? 'token' : 'dlt',
    });
  }
  return found;
}

/**
 * How many `{#var#}` blanks are left. The server's question: it refuses to
 * send a campaign that still has one, whoever composed it.
 */
export function countDltBlanks(...texts: (string | null | undefined)[]): number {
  return texts.reduce((sum, text) => sum + (text?.match(DLT_ONLY)?.length ?? 0), 0);
}

/**
 * Put `values[i]` where `blanks[i]` was, for the blanks of ONE field.
 *
 * Worked from the end backwards so the earlier positions are still true when
 * their turn comes. An empty value leaves that blank as it was.
 */
export function fillBlanks(text: string, blanks: Blank[], values: string[]): string {
  let next = text;
  for (let index = blanks.length - 1; index >= 0; index -= 1) {
    const value = values[index]?.trim();
    if (!value) continue;
    const blank = blanks[index];
    next = next.slice(0, blank.start) + value + next.slice(blank.end);
  }
  return next;
}
