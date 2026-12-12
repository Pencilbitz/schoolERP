import { normalisePhone } from '@/lib/validation/primitives';

/**
 * Admission validation that is about POLICY rather than shape.
 *
 * docs/architecture/admission/backend/04-validation-and-rules.md draws the line
 * this file sits on:
 *
 *   - Validation is shape. Is this a date? Is this phone ten digits? It is the
 *     same for every school, it is code, it lives in Zod.
 *   - Rules are policy. Is this child old enough? Is this a duplicate? It
 *     differs per school, it is data, and it lives here where a configured
 *     value can drive it.
 *
 * Conflating the two is how an ERP ends up needing a deploy to change a minimum
 * age — at which point the school enters fake dates of birth instead, and the
 * data is wrong forever.
 *
 * Everything below is pure. All I/O happens in the caller, which is what makes
 * these unit-testable and what stops a rule set of forty rules from producing
 * forty queries.
 */

/* -------------------------------------------------------------------------- */
/* Age                                                                         */
/* -------------------------------------------------------------------------- */

/**
 * The Indian academic year starts in April, and age eligibility is judged as at
 * a cut-off date rather than on the day of application — a child born in May is
 * not "too young" in March for a class starting in June.
 */
export interface AgeCutoff {
  month: number;
  day: number;
}

export const DEFAULT_AGE_CUTOFF: AgeCutoff = { month: 4, day: 1 };

export interface AgeBand {
  /** Inclusive. */
  minMonths: number | null;
  /** Inclusive. */
  maxMonths: number | null;
  /** Month/day the age is measured at. */
  cutoff?: AgeCutoff;
}

export function ageInMonthsAt(dob: string, at: Date): number | null {
  const born = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(born.getTime())) return null;
  let months =
    (at.getUTCFullYear() - born.getUTCFullYear()) * 12 + (at.getUTCMonth() - born.getUTCMonth());
  if (at.getUTCDate() < born.getUTCDate()) months -= 1;
  return months;
}

/** The cut-off date for the session a child is applying into. */
export function cutoffDateFor(sessionStartYear: number, cutoff: AgeCutoff = DEFAULT_AGE_CUTOFF): Date {
  return new Date(Date.UTC(sessionStartYear, cutoff.month - 1, cutoff.day));
}

export function formatMonths(months: number): string {
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (y === 0) return `${m}m`;
  if (m === 0) return `${y}y`;
  return `${y}y ${m}m`;
}

export interface AgeVerdict {
  passed: boolean;
  ageMonths: number | null;
  message?: string;
  /** What the registrar can do about it, offered as actions rather than prose. */
  remedies?: string[];
}

/**
 * Check a date of birth against a class's configured band.
 *
 * The message names the child's actual age, the required age and the date it is
 * measured at. "Age validation failed" tells a registrar nothing; they need to
 * know whether the child is two months short or two years.
 */
export function checkAge(
  dob: string | null | undefined,
  band: AgeBand | null | undefined,
  sessionStartYear: number,
  childName = 'This applicant',
  className = 'this class',
): AgeVerdict {
  if (!dob || !band) return { passed: true, ageMonths: null };

  const at = cutoffDateFor(sessionStartYear, band.cutoff ?? DEFAULT_AGE_CUTOFF);
  const months = ageInMonthsAt(dob, at);
  if (months === null) return { passed: true, ageMonths: null };

  const on = at.toISOString().slice(0, 10);

  if (band.minMonths !== null && months < band.minMonths) {
    return {
      passed: false,
      ageMonths: months,
      message:
        `${childName} will be ${formatMonths(months)} on ${on}. ` +
        `${className} needs at least ${formatMonths(band.minMonths)}.`,
      remedies: ['Apply for a lower class', 'Request an age relaxation'],
    };
  }

  if (band.maxMonths !== null && months > band.maxMonths) {
    return {
      passed: false,
      ageMonths: months,
      message:
        `${childName} will be ${formatMonths(months)} on ${on}. ` +
        `${className} allows at most ${formatMonths(band.maxMonths)}.`,
      remedies: ['Apply for a higher class', 'Request an age relaxation'],
    };
  }

  return { passed: true, ageMonths: months };
}

/* -------------------------------------------------------------------------- */
/* Duplicates                                                                  */
/* -------------------------------------------------------------------------- */

export interface DuplicateCandidate {
  id: string;
  student_name: string;
  parent_name: string | null;
  phone: string | null;
  email: string | null;
  dob: string | null;
  class_applied: string | null;
  status: string | null;
  created_at: string;
}

export interface DuplicateSignal {
  key: string;
  label: string;
  weight: number;
}

/**
 * Weights from §4.6. They are deliberately not all-or-nothing: a shared phone
 * with a different child's name is almost never a duplicate and almost always a
 * sibling, and treating it as a duplicate is what makes a family type all their
 * details twice.
 */
const SIGNALS = {
  phone_exact: { key: 'phone_exact', label: 'same phone number', weight: 45 },
  email_exact: { key: 'email_exact', label: 'same email address', weight: 35 },
  name_dob: { key: 'name_dob', label: 'same name and date of birth', weight: 40 },
  name_parent: { key: 'name_parent', label: 'same child and parent name', weight: 25 },
  parent_phone_only: { key: 'parent_phone_only', label: 'same phone, different child', weight: 15 },
} as const;

export type DuplicateVerdict = 'block' | 'warn' | 'sibling' | 'clear';

export interface DuplicateMatch {
  candidate: DuplicateCandidate;
  score: number;
  signals: DuplicateSignal[];
  verdict: DuplicateVerdict;
  message: string;
}

/** Normalised comparison: case, spacing and honorifics vary; the person does not. */
function normaliseName(value: string | null | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/\b(mr|mrs|ms|dr|shri|smt|kum|master|baby)\b\.?/g, '')
    .replace(/[^a-z\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Jaccard similarity over name tokens. Order-insensitive, which matters when
 *  "Aarav Kumar Sharma" and "Sharma Aarav" are the same child. */
function nameSimilarity(a: string, b: string): number {
  const setA = new Set(normaliseName(a).split(' ').filter(Boolean));
  const setB = new Set(normaliseName(b).split(' ').filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const token of setA) if (setB.has(token)) shared += 1;
  return shared / new Set([...setA, ...setB]).size;
}

export interface DuplicateInput {
  student_name: string;
  parent_name?: string | null;
  phone?: string | null;
  email?: string | null;
  dob?: string | null;
}

/**
 * Score one candidate against the record being entered.
 *
 * Pure and unit-testable: the caller does the query, this does the judgement.
 */
export function scoreDuplicate(
  input: DuplicateInput,
  candidate: DuplicateCandidate,
): DuplicateMatch {
  const signals: DuplicateSignal[] = [];

  const inPhone = normalisePhone(input.phone);
  const candPhone = normalisePhone(candidate.phone);
  const phoneMatch = Boolean(inPhone && candPhone && inPhone === candPhone);

  const emailMatch = Boolean(
    input.email &&
      candidate.email &&
      input.email.trim().toLowerCase() === candidate.email.trim().toLowerCase(),
  );

  const childSim = nameSimilarity(input.student_name, candidate.student_name);
  const parentSim =
    input.parent_name && candidate.parent_name
      ? nameSimilarity(input.parent_name, candidate.parent_name)
      : 0;
  const dobMatch = Boolean(input.dob && candidate.dob && input.dob === candidate.dob);

  const sameChild = childSim >= 0.8;

  if (phoneMatch && sameChild) signals.push(SIGNALS.phone_exact);
  if (emailMatch && sameChild) signals.push(SIGNALS.email_exact);
  if (sameChild && dobMatch) signals.push(SIGNALS.name_dob);
  if (sameChild && parentSim >= 0.8) signals.push(SIGNALS.name_parent);

  // The sibling branch: the contact matches but the child does not.
  const siblingLikely = (phoneMatch || emailMatch) && !sameChild;
  if (siblingLikely) signals.push(SIGNALS.parent_phone_only);

  const score = signals.reduce((total, s) => total + s.weight, 0);

  if (siblingLikely) {
    return {
      candidate,
      score,
      signals,
      verdict: 'sibling',
      message:
        `${candidate.student_name} is already on file with this contact. ` +
        'If they are siblings, link them so the family details are entered once.',
    };
  }

  if (score >= 60) {
    return {
      candidate,
      score,
      signals,
      verdict: 'block',
      message:
        `This looks like the same applicant as ${candidate.student_name}` +
        `${candidate.class_applied ? ` (${candidate.class_applied})` : ''} — ` +
        `${signals.map((s) => s.label).join(', ')}.`,
    };
  }

  if (score >= 30) {
    return {
      candidate,
      score,
      signals,
      verdict: 'warn',
      message:
        `Possibly the same applicant as ${candidate.student_name} — ` +
        `${signals.map((s) => s.label).join(', ')}. Check before continuing.`,
    };
  }

  return { candidate, score, signals, verdict: 'clear', message: '' };
}

export function summariseDuplicates(matches: DuplicateMatch[]): {
  blocking: DuplicateMatch[];
  warnings: DuplicateMatch[];
  siblings: DuplicateMatch[];
} {
  const ranked = [...matches].sort((a, b) => b.score - a.score);
  return {
    blocking: ranked.filter((m) => m.verdict === 'block'),
    warnings: ranked.filter((m) => m.verdict === 'warn'),
    siblings: ranked.filter((m) => m.verdict === 'sibling'),
  };
}

/* -------------------------------------------------------------------------- */
/* Printability — the check that runs before a document is produced            */
/* -------------------------------------------------------------------------- */

export interface PrintableIssue {
  field: string;
  label: string;
  message: string;
}

/**
 * Which fields a document genuinely cannot go out without.
 *
 * Keyed by template kind, because the answer differs: an application form with
 * no date of birth is incomplete, but an enquiry acknowledgement is not.
 */
const REQUIRED_FOR_KIND: Record<string, { field: string; label: string }[]> = {
  admission: [
    { field: 'student_name', label: "the student's name" },
    { field: 'class_applied', label: 'the class applied for' },
  ],
  letter: [{ field: 'student_name', label: "the student's name" }],
  receipt: [
    { field: 'student_name', label: "the student's name" },
    { field: 'application_no', label: 'an application number' },
  ],
  /**
   * The counter receipt (0235). Deliberately NOT the `receipt` list above:
   * that one demands an application number, and an application fee may be
   * collected at the ENQUIRY step, before any application exists — which is
   * the whole point of `collect_at_stage` (0233).
   *
   * The class is required rather than merely useful. It is what
   * `admission_receipt_template_for` ranks the design on and what
   * `admission_fee_lines` matches the fee against, so a record without one
   * cannot be told which receipt it should be printed on.
   */
  admission_receipt: [
    { field: 'student_name', label: "the applicant's name" },
    { field: 'class_applied', label: 'the class applied for' },
  ],
};

/**
 * Validate a record before it is rendered into a document.
 *
 * This is the check that stops a school posting an offer letter addressed to a
 * blank name. It reports EVERY missing field at once rather than the first,
 * because a registrar fixing them one round-trip at a time gives up.
 */
export function validateForPrint(
  record: Record<string, unknown>,
  kind: string,
): PrintableIssue[] {
  const required = REQUIRED_FOR_KIND[kind] ?? REQUIRED_FOR_KIND.letter;
  const issues: PrintableIssue[] = [];

  for (const { field, label } of required) {
    const value = record[field];
    if (value === null || value === undefined || String(value).trim() === '') {
      issues.push({
        field,
        label,
        message: `This document needs ${label}, which is blank on the record.`,
      });
    }
  }
  return issues;
}

/**
 * Tokens the template asks for that the record cannot fill.
 *
 * Not an error — §14.3 renders an unknown token as itself deliberately, so a
 * form printing `{{guardian_phone}}` visibly is a typo someone fixes, whereas a
 * blank is a form that goes out wrong for a year. This surfaces them as a
 * warning so the fix happens before 200 copies are printed.
 */
export function unresolvedTokens(
  tokens: string[],
  values: Record<string, string>,
): string[] {
  return tokens.filter((token) => {
    const value = values[token.toLowerCase()];
    return value === undefined || value === '';
  });
}
