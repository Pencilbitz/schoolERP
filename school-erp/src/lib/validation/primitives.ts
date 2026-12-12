import { z } from 'zod';

/**
 * Shared field primitives.
 *
 * docs/architecture/admission/backend/04-validation-and-rules.md §4.2.
 *
 * THE RULE THAT GOVERNS THIS FILE: `z.input` and `z.output` must be identical
 * for anything a form uses. `zodResolver` types `useForm<Output>` and then
 * requires the resolver to accept `Input`; a `.transform()` or a `.default()`
 * makes the two diverge and the form stops type-checking — or worse, compiles
 * and mis-parses. So every schema here is transform-free, and normalisation
 * happens in the server action AFTER parsing, where the shapes may differ
 * freely. `normalisePhone` below is a plain function for exactly that reason.
 *
 * Messages are written for the person filling the form, not the developer
 * reading the stack trace: they say what is wrong and what to do.
 */

/**
 * Indian mobile number.
 *
 * `\d{10}` accepts `0123456789`, which is not a number anyone can call — and
 * the parent discovers that when nobody rings them about their child's
 * admission. Real Indian mobile numbers begin 6, 7, 8 or 9.
 *
 * The optional `+91` and separators are accepted because staff copy numbers off
 * a diary in whatever form they were written; `normalisePhone` reduces them all
 * to ten digits before storage so search matches.
 */
export const INDIAN_MOBILE = /^(\+?91[\s-]?)?[6-9]\d{9}$/;

export const phoneField = z
  .string()
  .trim()
  .regex(INDIAN_MOBILE, 'Enter a 10-digit mobile number starting 6, 7, 8 or 9');

export const optionalPhoneField = z
  .union([phoneField, z.literal('')])
  .nullable()
  .optional();

/** Reduce any accepted form to the ten digits that get stored and searched. */
export function normalisePhone(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length === 10) return digits;
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits || null;
}

export const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('Enter a valid email address, like name@example.com'));

export const optionalEmailField = z
  .union([z.string().trim().pipe(z.email('Enter a valid email address')), z.literal('')])
  .nullable()
  .optional();

/**
 * Domains that are almost always a typo. A warning, never a block — someone
 * really might own gmial.com, and refusing their address is worse than asking.
 */
const TYPO_DOMAINS: Record<string, string> = {
  'gmial.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gnail.com': 'gmail.com',
  'yahooo.com': 'yahoo.com',
  'yaho.com': 'yahoo.com',
  'hotmial.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'rediffmial.com': 'rediffmail.com',
};

export function suggestEmail(email: string | null | undefined): string | null {
  if (!email?.includes('@')) return null;
  const [local, domain] = email.toLowerCase().split('@');
  const fix = TYPO_DOMAINS[domain];
  return fix ? `${local}@${fix}` : null;
}

/** Indian PIN code. Never starts with 0 — no postal circle uses it. */
export const pincodeField = z
  .string()
  .trim()
  .regex(/^[1-9][0-9]{5}$/, 'Enter a 6-digit PIN code');

export const optionalPincodeField = z
  .union([pincodeField, z.literal('')])
  .nullable()
  .optional();

export const isoDateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');

export const optionalIsoDateField = z
  .union([isoDateField, z.literal('')])
  .nullable()
  .optional();

export const moneyField = z
  .number()
  .nonnegative('An amount cannot be negative')
  .multipleOf(0.01, 'Amounts go to at most two decimal places');

/**
 * A reason, wherever one is required.
 *
 * Shared rather than re-declared because a reason is demanded in eleven places
 * and "at least 10 characters" has to mean the same thing in all of them. A
 * rejection reason of "no" helps nobody: the parent reads it.
 */
export const reasonField = z
  .string()
  .trim()
  .min(10, 'Give a reason of at least 10 characters — the applicant will read this');

/** Aadhaar: 12 digits, never starting 0 or 1. Format only; never logged or exported. */
export const aadhaarField = z
  .string()
  .trim()
  .regex(/^[2-9]\d{11}$/, 'An Aadhaar number is 12 digits and does not start with 0 or 1');

/** IFSC: four letters, a zero, then six alphanumerics. */
export const ifscField = z
  .string()
  .trim()
  .toUpperCase()
  .pipe(z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid IFSC code'));
