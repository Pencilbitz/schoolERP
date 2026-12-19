import { z } from 'zod';

import { MASTER_SCHOOL_CODE } from '@/lib/auth/master-code';

/** Login accepts either a real email address or a school-scoped username. */
export const loginSchema = z.object({
  /**
   * Optional, and usually absent.
   *
   * The sign-in screen stopped asking for it: on a tenant subdomain the address
   * already names the school, and on the common address the person's own
   * memberships name every school they could mean — so a code is a question the
   * system can answer for itself, asked of somebody who may never have been
   * told the answer. The field survives in the schema because the SERVER still
   * uses it when the host supplies one, and because the master door is a code.
   */
  schoolCode: z
    .string()
    .trim()
    .max(20, 'School code is too long')
    .regex(/^[A-Za-z0-9-]+$/, 'Only letters, numbers and hyphens')
    .optional(),
  identifier: z.string().trim().min(1, 'Enter your email or username'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  /**
   * Stable per-browser id, minted client-side. Optional because a browser with
   * storage blocked still has to be able to sign in — it just won't appear in
   * the device list.
   */
  deviceId: z.string().trim().max(64).optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const schoolCodeSchema = z.object({
  code: z.string().trim().min(2).max(20),
});

/**
 * Sign-in by one-time code.
 *
 * Two steps, two schemas: ask for a code, then exchange it for a session.
 *
 * -- Why the first field is not an email field ------------------------------
 * It used to be, and that refused by name every account with a synthetic
 * `.staff.local` / `.student.local` / `.parent.local` address — which is most
 * of them. A parent whose only identifier is a mobile number could not use the
 * screen at all, while the password-reset screen one click away reached them
 * perfectly well. So this takes the same identifier `passwordResetStartSchema`
 * takes, and the server decides what kind of thing it is.
 *
 * -- Why the school code is gone --------------------------------------------
 * Same reason it left the password form: on a tenant subdomain the address
 * already names the school, and on the common address the person's own
 * memberships name every school they could mean. The server reads the host.
 */
export const signInCodeRequestSchema = z.object({
  identifier: z.string().trim().min(1, 'Enter your mobile number, email or username'),
  /**
   * The answer to "Which school?" when the number is linked to several:
   * `<schoolId>` or `<schoolId>:parent|staff` — see `parseSchoolChoice`.
   */
  schoolId: z
    .string()
    .regex(/^[0-9a-f-]{36}(:(parent|staff))?$/i)
    .optional(),
});

export type SignInCodeRequestInput = z.infer<typeof signInCodeRequestSchema>;

export const signInCodeVerifySchema = z.object({
  challengeId: z.uuid(),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
  /** Same per-browser id the password path sends, so the device list agrees. */
  deviceId: z.string().trim().max(64).optional(),
});

export type SignInCodeVerifyInput = z.infer<typeof signInCodeVerifySchema>;

export const forgotPasswordSchema = z.object({
  email: z.email('Enter a valid email address'),
});

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z
  .object({
    password: z.string().min(8, 'Use at least 8 characters'),
    confirmPassword: z.string(),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/* -------------------------------------------------------------------------- */
/* Recovery by code (0491)                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Three steps, three schemas: name yourself, prove the code, choose a password.
 *
 * -- Why the first field is not an email field --------------------------------
 * Because most accounts here have no mailbox. Bulk activation mints synthetic
 * `.staff.local` / `.student.local` / `.parent.local` addresses so Supabase has
 * something unique to key a user on; a parent signs in with their mobile
 * number and a teacher with an employee id. An `z.email()` on this field would
 * refuse, at the browser, the very people the screen exists for.
 *
 * So it takes a string and the SERVER decides what kind of thing it is — the
 * same `parseIdentifier` sign-in uses, so what gets somebody in is what gets
 * them back in. The one rule kept here is non-emptiness, because that is the
 * only thing a form can know on its own.
 */
export const passwordResetStartSchema = z.object({
  identifier: z.string().trim().min(1, 'Enter your mobile number, email or username'),
});

export type PasswordResetStartInput = z.infer<typeof passwordResetStartSchema>;

export const passwordResetVerifySchema = z.object({
  challengeId: z.uuid(),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

export type PasswordResetVerifyInput = z.infer<typeof passwordResetVerifySchema>;

/**
 * Proving a code the SCHOOL sent, on `/activate` (2026-12-02).
 *
 * An identifier instead of a challenge id: somebody whose login was just
 * created was sent an OTP they never asked for, so they name it by their
 * username, mobile number or email. See `claimAuthChallengeForIdentifier`.
 */
export const activationVerifySchema = z.object({
  identifier: z.string().trim().min(1, 'Enter your username, mobile number or email'),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit OTP'),
});

export type ActivationVerifyInput = z.infer<typeof activationVerifySchema>;

/**
 * The last step carries the ticket the verify step handed back — see the header
 * of migration 0491 for why the carrier is a ticket and not a session.
 *
 * The password rules match `resetPasswordSchema` exactly. Two different minimum
 * lengths on two screens that both say "choose a new password" is how a person
 * ends up refused by a rule they were not shown.
 */
export const passwordResetCompleteSchema = z
  .object({
    challengeId: z.uuid(),
    ticket: z.string().min(1),
    password: z.string().min(8, 'Use at least 8 characters'),
    confirmPassword: z.string(),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export type PasswordResetCompleteInput = z.infer<typeof passwordResetCompleteSchema>;

/**
 * Changing the address you sign in with.
 *
 * Typed twice, like a password, and for the same reason: a typo in an address
 * nobody can read back to you locks you out of the account you were trying to
 * secure. The second field is the only check available — the system cannot know
 * whether an address exists until it has already sent to it.
 */
export const emailChangeSchema = z
  .object({
    email: z.email('Enter a valid email address').max(160),
    confirmEmail: z.string(),
  })
  .refine((values) => values.email.toLowerCase() === values.confirmEmail.toLowerCase(), {
    message: 'The two addresses do not match',
    path: ['confirmEmail'],
  });

export type EmailChangeInput = z.infer<typeof emailChangeSchema>;

/** First-run wizard: an admin without a school creates one. */
export const schoolSetupSchema = z.object({
  name: z.string().trim().min(2, 'School name is required').max(120),
  code: z
    .string()
    .trim()
    .min(2, 'A school code is required')
    .max(20)
    .regex(/^[A-Za-z0-9-]+$/, 'Only letters, numbers and hyphens')
    .transform((value) => value.toUpperCase())
    // Taking this code would hand the school the platform's own sign-in door.
    .refine((value) => value !== MASTER_SCHOOL_CODE, `"${MASTER_SCHOOL_CODE}" is reserved.`),
  board: z.string().trim().max(60).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  phone: z
    .string()
    .trim()
    .max(20)
    .regex(/^[0-9+\-\s()]*$/, 'Enter a valid phone number')
    .optional()
    .nullable(),
  email: z.union([z.email('Enter a valid email'), z.literal('')]).optional().nullable(),
});

export type SchoolSetupInput = z.infer<typeof schoolSetupSchema>;
