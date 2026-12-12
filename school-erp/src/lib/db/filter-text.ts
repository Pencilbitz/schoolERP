/**
 * Putting a person's search text inside a PostgREST filter.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * `.or()` does not take values, it takes a filter EXPRESSION, and supabase-js
 * hands that string to PostgREST unchanged:
 *
 *     .or(`first_name.ilike.%${q}%,last_name.ilike.%${q}%`)
 *
 * The comma, the parentheses and the dot are PostgREST's own grammar. A parent
 * searching for `Smith, John` therefore sends a filter PostgREST cannot parse,
 * and the answer is not "no matches" but:
 *
 *     400  PGRST100  failed to parse logic tree
 *
 * Most callers destructure `{ data }` without looking at `error`, so `data` is
 * null and the screen says the school has no such student. The search does not
 * report a failure; it reports an absence, which is worse.
 *
 * ── Why quoting rather than escaping ───────────────────────────────────────
 * Backslash-escaping the offending characters is the obvious fix and does not
 * work — PostgREST has no backslash escape at this level, and `\,` fails to
 * parse exactly like `,` does. It was tried in the codebase, in
 * `discipline/actions.ts`, and that search had been broken for every name with
 * a comma in it since the day it was written.
 *
 * Double quotes are the mechanism PostgREST actually documents: inside them a
 * comma, a bracket, a dot and a `%` are all literal text. Only `"` and `\` have
 * to go, because they would end the quoted string.
 *
 * ── Why `*` is removed rather than quoted ──────────────────────────────────
 * `*` survives quoting as an `ilike` wildcard, so `a*b` matches far more than a
 * person typing it meant. It is dropped so that a search means a search.
 *
 * ── The rule is the product's, not this file's ─────────────────────────────
 * Anything that composes a PostgREST filter from text a person typed owes the
 * same two things, and they are separate obligations:
 *
 *   1. QUOTE the operand — `likeOperand` / `eqOperand` here, the identical
 *      `"%…%"` form anywhere else.
 *   2. SURFACE the error. Quoting is what stops `PGRST100` being raised;
 *      reading `error` is what stops the next unquoted operand (or any other
 *      failure) from being painted as an empty result. A screen that renders
 *      "No student matches" from a null `data` it never checked is telling a
 *      teacher the school has no such child, and that is the half of this
 *      defect no helper can fix for its callers.
 *
 * The Flutter app builds the same `.or('first_name.ilike.%$q%,…')` string with
 * the raw text and has no equivalent of either half on its student search, so
 * "Kumar, R" reports an absence there. Its copy is owned by the app; the rule
 * is this one.
 */

/**
 * The quoted operand for an `ilike` filter — quotes included.
 *
 * ```ts
 * query.or(`first_name.ilike.${likeOperand(q)},last_name.ilike.${likeOperand(q)}`)
 * ```
 */
export function likeOperand(raw: string, maxLength = 80): string {
  const clean = raw
    .replace(/["\\*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
  return `"%${clean}%"`;
}

/**
 * The quoted operand for an exact `eq` filter.
 *
 * The same grammar problem reaches `eq` too — a visitor's identity-proof number
 * with a comma in it breaks the same lookup.
 */
export function eqOperand(raw: string, maxLength = 120): string {
  return `"${raw.replace(/["\\]/g, '').trim().slice(0, maxLength)}"`;
}
