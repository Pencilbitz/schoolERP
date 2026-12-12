import { differenceInMonths, format, isValid, parse } from 'date-fns';

/**
 * The age rule, said in words, in one place.
 *
 * Two forms ask for a date of birth — the office's enquiry form and the public
 * one a parent fills in — and until now neither said what the school's age rule
 * was. The refusal came from the trigger in 0081, after submitting, and read
 * "This date of birth is outside the age range set for Nursery" without ever
 * naming the range. 0231 fixed the refusal; this fixes the part before it, so
 * the requirement is on screen while the date is being typed.
 *
 * Both forms import from here rather than each wording it, because a parent
 * ringing to ask why their date was refused is read the sentence the clerk has
 * on their screen, and the two had better be the same sentence.
 *
 * ── Why the check is duplicated at all ─────────────────────────────────────
 * It is not a duplicate of the rule, it is a preview of it. The trigger is
 * still the only thing that decides, and it runs on every write including the
 * ones no form produced. What this buys is that a parent on a phone is told
 * which field is wrong, and what would be right, instead of being handed a
 * database sentence after losing the rest of what they typed.
 */

const ISO = 'yyyy-MM-dd';

export interface AgeRule {
  dob_from?: string | null;
  dob_to?: string | null;
  min_age?: number | null;
  max_age?: number | null;
}

export interface AgePolicy {
  /** False when the school has not switched the check on — nothing is refused. */
  enabled: boolean;
  mode: 'dob' | 'age';
  /** The date ages are measured at, `yyyy-MM-dd`. Resolved on the server. */
  reference: string;
  /** Keyed on the class NAME, because that is what both forms hold. */
  byClass: Record<string, AgeRule>;
}

function toDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const parsed = parse(iso, ISO, new Date());
  return isValid(parsed) ? parsed : null;
}

const day = (iso: string | null | undefined) => {
  const date = toDate(iso);
  return date ? format(date, 'd MMM yyyy') : null;
};

/** `5.00` → `5`, `5.50` → `5.5`. A school writes ages the short way. */
function age(value: number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(Number(value));
}

/** True once the rule says anything at all about the mode in force. */
export function ruleApplies(rule: AgeRule | undefined, mode: 'dob' | 'age'): boolean {
  if (!rule) return false;
  return mode === 'dob'
    ? Boolean(rule.dob_from || rule.dob_to)
    : rule.min_age !== null && rule.min_age !== undefined
      ? true
      : rule.max_age !== null && rule.max_age !== undefined;
}

/**
 * What this class will accept, as a sentence — or null when it accepts anybody.
 *
 * Worded to sit under a date field as a requirement ("Must be born on or after
 * …"), which is the same fact the refusal states and deliberately close to the
 * same words.
 */
export function describeRule(rule: AgeRule | undefined, policy: AgePolicy): string | null {
  if (!policy.enabled || !ruleApplies(rule, policy.mode)) return null;

  if (policy.mode === 'dob') {
    const from = day(rule?.dob_from);
    const to = day(rule?.dob_to);
    if (from && to) return `Must be born between ${from} and ${to}, both included.`;
    if (from) return `Must be born on or after ${from}.`;
    return `Must be born on or before ${to}.`;
  }

  const on = day(policy.reference) ?? 'the cut-off date';
  const min = rule?.min_age;
  const max = rule?.max_age;
  if (min != null && max != null) return `Must be aged ${age(min)} to ${age(max)} on ${on}.`;
  if (min != null) return `Must be aged ${age(min)} or over on ${on}.`;
  return `Must be aged ${age(max)} or under on ${on}.`;
}

/** Years and whole months, the resolution `admission_age_ok` actually has. */
function ageOn(dob: Date, reference: Date): { value: number; label: string } {
  const months = Math.max(0, differenceInMonths(reference, dob));
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return {
    value: years + rest / 12,
    label:
      rest === 0
        ? `${years} year${years === 1 ? '' : 's'}`
        : `${years} year${years === 1 ? '' : 's'} ${rest} month${rest === 1 ? '' : 's'}`,
  };
}

/**
 * Why this date of birth will be refused, or null when it will not be.
 *
 * Null is also the answer for a date that has not been typed yet and for a
 * class with no rule — this says "there is a problem", never "there is not one",
 * because the thing that decides is the trigger.
 */
export function explainAgeProblem(
  dobIso: string | null | undefined,
  className: string | null | undefined,
  policy: AgePolicy,
): string | null {
  if (!policy.enabled || !dobIso || !className) return null;

  const rule = policy.byClass[className];
  if (!ruleApplies(rule, policy.mode)) return null;

  const dob = toDate(dobIso);
  if (!dob) return null;

  if (policy.mode === 'dob') {
    const from = toDate(rule?.dob_from);
    const to = toDate(rule?.dob_to);
    // Both ends inclusive, matching 0081 and the wording on the setup screen.
    if (from && dob < from) {
      return `${className} takes children born on or after ${day(rule?.dob_from)}. ${day(dobIso)} is too early — this child is too old for the class.`;
    }
    if (to && dob > to) {
      return `${className} takes children born on or before ${day(rule?.dob_to)}. ${day(dobIso)} is too late — this child is too young for the class.`;
    }
    return null;
  }

  const reference = toDate(policy.reference);
  if (!reference) return null;

  const actual = ageOn(dob, reference);
  const on = day(policy.reference);

  if (rule?.min_age != null && actual.value < Number(rule.min_age)) {
    return `${className} takes children aged ${age(rule.min_age)} or over on ${on}. This child would be ${actual.label} — too young.`;
  }
  if (rule?.max_age != null && actual.value > Number(rule.max_age)) {
    return `${className} takes children aged ${age(rule.max_age)} or under on ${on}. This child would be ${actual.label} — too old.`;
  }
  return null;
}
