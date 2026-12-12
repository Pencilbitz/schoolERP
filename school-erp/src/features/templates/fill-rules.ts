/**
 * Which of a design's lines a person may type on before it is printed.
 *
 * ── The one rule this replaces ─────────────────────────────────────────────
 * Since 0083 every print path in the product has asked the same question and
 * accepted the same answer: is this token empty? If so, draw a box. That is
 * right for the lines it was written for — conduct on a transfer certificate,
 * the purpose a bonafide is issued for — and it is a decision made by whether
 * a column happens to be null, which is not the same thing as a decision.
 *
 * It was wrong in both directions at once:
 *
 *   · A blank that should STAY blank grew a box anyway. An admission form with
 *     a Mother's occupation nobody recorded invited a clerk to invent one at
 *     the counter, onto a document the family keeps for years.
 *
 *   · A line the record HAS answered could never be amended for one printing.
 *     A category the family has since produced a certificate for is corrected
 *     on the record, properly — and the form being handed over this minute
 *     still says the old thing, so the clerk reaches for a pen.
 *
 * ── The three answers ──────────────────────────────────────────────────────
 *   never   print what the record says and nothing else — no box, even blank.
 *   blank   a box only where the record has nothing. The rule since 0083.
 *   always  a box even where the record HAS a value, pre-filled with it, so it
 *           can be amended for this printing only.
 *
 * ── Why `blank` is never stored ────────────────────────────────────────────
 * It is what every design in the estate already does, and none of them has
 * ever been asked this question. An absent entry means `blank`, so a school's
 * answer is recorded only where it differs from the one the product already
 * gave, and switching a field back to the default REMOVES the entry rather
 * than writing a third word nobody reads. See migration 0503, which holds the
 * same shape as a check constraint.
 *
 * ── What `always` is not ───────────────────────────────────────────────────
 * It is not an edit of the record. The answer is filed against the DOCUMENT —
 * `admission_form_answers` and its siblings — exactly as a `blank` answer has
 * been since 0255, and the register, the receipt and the child's file go on
 * saying what the record says. That is the whole reason amending one piece of
 * paper is a safe thing for a school to be able to allow.
 */

export type FillRule = 'never' | 'blank' | 'always';

/**
 * Token → rule, holding only what differs from the default.
 *
 * Typed as the stored words rather than `FillRule` so that a `blank` entry
 * cannot be written by accident: the sparse map is what migration 0503's
 * constraint accepts, and a third word in it would be refused at the database
 * with an error nobody reading this file would expect.
 */
export type FillRules = Record<string, 'never' | 'always'>;

/** What this design says about one token. Unmentioned is the default. */
export function ruleFor(rules: FillRules | null | undefined, token: string): FillRule {
  return rules?.[token.toLowerCase()] ?? 'blank';
}

/**
 * The tokens whose typed answer beats what the record says.
 *
 * Handed to `withTyped`, whose own rule — fill EMPTY tokens only — is the one
 * that keeps a printed document and the register from disagreeing about a
 * child's date of birth. These are the exceptions the school has asked for by
 * name, one field at a time, and nothing else may override.
 */
export function overridingTokens(rules: FillRules | null | undefined): Set<string> {
  return new Set(
    Object.entries(rules ?? {})
      .filter(([, rule]) => rule === 'always')
      .map(([token]) => token.toLowerCase()),
  );
}

/**
 * A stored map, read back from a column that anything could have written to.
 *
 * The database checks this too (0503). Parsed again here because the print
 * path decides, from this value, whether a clerk may overwrite what the record
 * says — and a reader that trusts its input to be the shape it expects is a
 * reader that will one day be handed something else.
 */
export function parseFillRules(value: unknown): FillRules {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};

  const out: FillRules = {};
  for (const [token, rule] of Object.entries(value as Record<string, unknown>)) {
    if (rule === 'never' || rule === 'always') out[token.toLowerCase()] = rule;
  }

  return out;
}

/**
 * The map as it should be stored after one field is set.
 *
 * Setting a field back to `blank` deletes its entry rather than writing the
 * word — see the note above on why the map is sparse.
 */
export function withRule(rules: FillRules, token: string, rule: FillRule): FillRules {
  const key = token.toLowerCase();
  const next = { ...rules };

  if (rule === 'blank') delete next[key];
  else next[key] = rule;

  return next;
}

/** How the three read on a screen, in the school's terms rather than ours. */
export const FILL_RULE_LABELS: Record<FillRule, string> = {
  never: 'Never — print only',
  blank: 'When blank',
  always: 'Always — amendable',
};

export const FILL_RULE_HINTS: Record<FillRule, string> = {
  never: 'No box, even when the record has nothing. The line prints empty.',
  blank: 'A box only where the record cannot answer. This is the default.',
  always: "A box even where the record has a value, filled in with it, so it can be changed on this document. The record itself is not touched.",
};
