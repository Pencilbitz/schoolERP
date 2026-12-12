import { formatCurrency } from '@/lib/format';

/**
 * What one person is allowed to give away — the pure half (0336).
 *
 * ── Why this is split from `discount-limits.ts` ────────────────────────────
 * That module is `server-only`, because it reads the database. The RULE is not:
 * the dialog where a clerk types an amount has to be able to say, as they type,
 * that the figure is over what they may give — and it can only do that if the
 * matcher crosses to the browser. The same split `approval-band-policy.ts` and
 * `approval-bands.ts` already make, for the same reason, and what must never be
 * split is the rule itself.
 *
 * ── Why this is not the approval bands ─────────────────────────────────────
 * The bands answer "who signs for this much". This answers "may this person
 * propose it at all", and the difference is the whole point: a band above the
 * amount produces a REQUEST, which is a promise already made to a family that
 * somebody senior now has to take back. A school that tells its counter clerk
 * "you can settle up to a thousand yourself" is not asking for a queue — it is
 * saying the ₹40,000 discount must not leave the window.
 *
 * So this refuses, and refuses in the clerk's own words: the group's name and
 * its ceiling, because "you are on Counter staff, which stops at ₹1,000" is
 * something a person can act on and "not permitted" is not.
 *
 * ── Why nobody is limited by default ──────────────────────────────────────
 * A person in no group has no ceiling. The restriction is opt-in, so a school
 * that never opens the screen is unaffected by the feature existing — and a
 * school that does opens it deliberately, group by group.
 */
export interface DiscountCeiling {
  /** The group this person is in. Null when they are in none. */
  name: string | null;
  /** Largest fixed-rupee discount. Null is no ceiling of that kind. */
  maxAmount: number | null;
  /** Largest percentage. Null is no ceiling of that kind. */
  maxPercent: number | null;
}

export const NO_CEILING: DiscountCeiling = {
  name: null,
  maxAmount: null,
  maxPercent: null,
};

/**
 * Why this discount is over the person's ceiling, or null when it is not.
 *
 * ── Why the message names the group ────────────────────────────────────────
 * Because the clerk is about to say something to a parent, and the two useful
 * sentences are "I can do that" and "I have to ask somebody". A refusal reading
 * "not permitted" leaves them with neither. The group's own name is also the
 * thing a school can act on when the answer is wrong — somebody is in the
 * wrong group, and that is a five-second fix on a screen that exists.
 *
 * Pure, and exported, so the dialog can say the same sentence before the button
 * is pressed that the server says when it is. Same rule, one copy.
 */
export function overCeiling(
  ceiling: DiscountCeiling,
  kind: 'amount' | 'percent',
  value: number,
): string | null {
  if (!ceiling.name) return null;

  if (kind === 'amount') {
    if (ceiling.maxAmount === null || value <= ceiling.maxAmount) return null;
    return `${formatCurrency(value)} is over what you may give. You are on “${ceiling.name}”, which stops at ${formatCurrency(ceiling.maxAmount)} — somebody on a higher limit has to raise this one.`;
  }

  if (ceiling.maxPercent === null || value <= ceiling.maxPercent) return null;
  return `${value}% is over what you may give. You are on “${ceiling.name}”, which stops at ${ceiling.maxPercent}% — somebody on a higher limit has to raise this one.`;
}

/** How the ceiling reads on a screen that wants to state it up front. */
export function describeCeiling(ceiling: DiscountCeiling): string | null {
  if (!ceiling.name) return null;

  const parts: string[] = [];
  if (ceiling.maxAmount !== null) parts.push(formatCurrency(ceiling.maxAmount));
  if (ceiling.maxPercent !== null) parts.push(`${ceiling.maxPercent}%`);

  if (parts.length === 0) return `You are on “${ceiling.name}”, which sets no ceiling.`;
  return `You are on “${ceiling.name}” — up to ${parts.join(' or ')}.`;
}
