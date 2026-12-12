/**
 * The gaps a template leaves for the sender to fill.
 *
 * Two kinds, and both would otherwise reach a parent's phone as braces:
 *
 *  - A DLT blank — `{#var#}`, or one of the typed ones the portal now issues
 *    (`{#numeric#}`, `{#url#}`, `{#alphanumeric#}`). The registration holds the
 *    wording AROUND it and lets the blank carry anything up to thirty
 *    characters; the operator matches the rest word for word. Sent unfilled it
 *    still matches, so nothing refuses it, and four hundred families read
 *    "Dear Parent, {#var#} is due".
 *
 *  - A `{{token}}` this composer cannot answer. `personalise` substitutes the
 *    tokens in its own table and leaves any other verbatim, and the templates
 *    written for automatic alerts use ones only their own event can supply —
 *    `{{amount}}`, `{{due_date}}`. Picked in the composer, those go out as
 *    typed and are billed for.
 *
 * Pure text in, positions out, so the composer and the server's send path can
 * ask the same question of the same words.
 */

/** What an operator lets one DLT blank carry. Longer and the text no longer matches. */
export const DLT_BLANK_MAX = 30;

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
 * How many DLT blanks are left. The server's question: it refuses to send a
 * campaign that still has one, whoever composed it.
 */
export function countDltBlanks(...texts: (string | null | undefined)[]): number {
  return texts.reduce((sum, text) => sum + (text?.match(DLT_ONLY)?.length ?? 0), 0);
}

/**
 * Does `sent` still say what `registered` was approved to say?
 *
 * The operator matches an SMS against its registration word for word outside
 * the blanks, and each `{#var#}` may carry up to thirty characters. A sender
 * who picks a registered template and then rewords it gets "sent" from the
 * gateway and nothing on the phone, or "Invalid Template Match" from Spring
 * Edge. The composer asks this so it can say so before the send.
 *
 * Whitespace runs count as one space on both sides, so a line break the
 * textarea added does not raise a false alarm. A `{{token}}` in the
 * registered text matches anything, because `personalise` replaces it per
 * recipient after this check.
 */
export function matchesRegistered(registered: string, sent: string): boolean {
  const squash = (text: string) => text.replace(/\s+/g, ' ').trim();
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // `split` on a pattern with one capturing group gives literal, capture,
  // literal, capture … The capture is the token name for a `{{token}}` and
  // undefined for a DLT blank, which is how the two are told apart.
  const pattern = squash(registered)
    .split(BLANK)
    .map((piece, index) => {
      if (index % 2 === 0) return escape(piece ?? '');
      return piece === undefined ? `[\\s\\S]{0,${DLT_BLANK_MAX}}` : '[\\s\\S]*?';
    })
    .join('');

  return new RegExp(`^${pattern}$`).test(squash(sent));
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
