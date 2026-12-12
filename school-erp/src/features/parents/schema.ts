import { z } from 'zod';

/**
 * Validation for the parent directory and the credential flows.
 *
 * A plain module — no `'use server'` — so the client forms and the server
 * actions parse against the same object rather than two that drift.
 */

export const GUARDIAN_RELATIONS = ['father', 'mother', 'guardian'] as const;

/**
 * A mobile number, normalised the way the office writes it down.
 *
 * Spaces, dashes and brackets are stripped; a leading `+` survives because an
 * international number without it is a different number. Nothing here validates
 * a country's numbering plan — a school in one district writing ten digits and
 * a school in another writing twelve are both right, and a regex that decided
 * between them would lock one of them out of their own parent list.
 */
export function normalisePhone(value: string): string {
  const trimmed = value.trim();
  const plus = trimmed.startsWith('+');
  const digits = trimmed.replace(/[^0-9]/g, '');
  return plus ? `+${digits}` : digits;
}

const phoneField = z
  .string()
  .trim()
  .min(6, 'Enter a mobile number')
  .max(20, 'That number is too long')
  .transform(normalisePhone)
  .refine((value) => value.replace(/\D/g, '').length >= 6, {
    message: 'Enter a mobile number',
  });

export const guardianSchema = z.object({
  full_name: z.string().trim().min(1, 'Name is required').max(120),
  phone: phoneField,
  email: z.union([z.email('Enter a valid email'), z.literal('')]).optional().default(''),
  relation: z.enum(GUARDIAN_RELATIONS).default('guardian'),
  notes: z.string().trim().max(500).optional().default(''),
  is_active: z.boolean().default(true),
});

export type GuardianInput = z.infer<typeof guardianSchema>;

/**
 * The form-facing type: the schema's INPUT, not its output.
 *
 * `phone` is transformed and four fields carry defaults, so `z.infer` describes
 * what the ACTION receives — every field present and normalised — while a form
 * binds to what the USER types. Handing `useForm` the output type makes the
 * resolver's parameter types disagree, which `tsc` reports as an unassignable
 * `Resolver<...>` and no amount of casting the values fixes. Same split as
 * `RoleInput` in `@/features/access/schema`.
 */
export type GuardianFormInput = z.input<typeof guardianSchema>;

/**
 * Which adults a "build from roll" run should derive.
 *
 * The default is all three because that is what the admission form collects,
 * but a school that types the father's number into `guardian_phone` and leaves
 * the parents block empty wants only `guardian` — running the other two would
 * give it a column of "Father of Arjun" placeholders to correct by hand.
 */
export const syncGuardiansSchema = z.object({
  relations: z
    .array(z.enum(GUARDIAN_RELATIONS))
    .min(1, 'Pick at least one of father, mother or guardian')
    .default([...GUARDIAN_RELATIONS]),
});

export type SyncGuardiansInput = z.infer<typeof syncGuardiansSchema>;

export const linkChildSchema = z.object({
  guardianId: z.uuid(),
  studentId: z.uuid(),
  relation: z.enum(GUARDIAN_RELATIONS).default('guardian'),
  is_primary: z.boolean().default(false),
});

export type LinkChildInput = z.infer<typeof linkChildSchema>;

/**
 * How a batch of parent logins gets its passwords.
 *
 * `generated` is the default and the one to prefer: one password per parent,
 * random, shown once in the results table and sent by SMS. `shared` gives the
 * whole batch the same starting password, which is what a school does when it
 * intends to read it out at a parents' evening — occasionally the right answer,
 * never the safe one, so it is the option you have to choose.
 */
/**
 * `otp` (2026-12-02, the default): no password is issued at all. The account is
 * created with a random one nobody sees, and the parent is sent an OTP by SMS
 * and by email. They open `/activate`, type their username, mobile number or
 * email and the OTP, and choose their own password. It is also the only mode
 * whose SMS can actually be delivered: the approved DLT templates are OTPs, and
 * none carries a password.
 */
export const PASSWORD_MODES = ['otp', 'generated', 'shared'] as const;
export type PasswordMode = (typeof PASSWORD_MODES)[number];

/**
 * What a parent types in the username box.
 *
 * ── Why this is a choice and not a constant ────────────────────────────────
 * Schools disagree about what a family already knows by heart, and both
 * answers are right in their own building.
 *
 *  * `phone` — the parent's own mobile. The default, and the one the SMS is
 *    shaped for: it is unique inside a school, it is what the office asks for
 *    on the telephone, and the family has never had to be told it.
 *  * `admission` — the child's admission number with a letter for who this is:
 *    `ADM0001` + `f`/`m`/`g`. Schools that print the admission number on the
 *    diary, the ID card and every circular use it as the family's index, and
 *    the letter is what keeps a father's login apart from a mother's on the
 *    same child. A parent of two children is keyed on the PRIMARY child — one
 *    adult is one login however many children they have, so one of the numbers
 *    has to win.
 *  * `email` — the parent's real address, used as-is. This is the only option
 *    that produces an account which can use the login screen's own password
 *    reset, because it is the only one whose address can receive mail. It
 *    refuses a parent who has no address on file rather than inventing one.
 *
 * The first two mint a synthetic `@{code}.parent.local` address, which is why
 * they can be a school-wide choice at all; see `activateGuardianAccounts`.
 */
export const USERNAME_SOURCES = ['phone', 'admission', 'email'] as const;
export type UsernameSource = (typeof USERNAME_SOURCES)[number];

export const activateGuardianAccountsSchema = z
  .object({
    /*
     * The ceiling the UI already believes in.
     *
     * `parent-directory.tsx` states it outright — "activateGuardianAccountsSchema
     * caps a call at 200" — and chunks its batch at 200 BECAUSE of that. The cap
     * was never actually here, so the sentence was describing a guarantee that
     * did not exist and the chunking was the only thing enforcing it.
     *
     * That matters beyond tidiness. This is a server action: the screen is one
     * caller, not the only one. Anything sending five thousand ids in a single
     * call gets a query string no proxy will carry, and a `.in()` read that
     * PostgREST silently truncates at 1,000 — so the action would report on a
     * thousand parents and quietly ignore the rest, on a screen whose output is
     * sign-in credentials being sent to families.
     */
    guardianIds: z
      .array(z.uuid())
      .min(1, 'Select at least one parent')
      .max(200, 'Too many parents at once — the screen sends these 200 at a time'),
    passwordMode: z.enum(PASSWORD_MODES).default('otp'),
    /** Required only when `passwordMode` is `shared`. */
    password: z.string().optional().default(''),
    /** Which string the family signs in with — see `USERNAME_SOURCES`. */
    usernameSource: z.enum(USERNAME_SOURCES).default('phone'),
    /** Send the credentials by SMS as each account is created. */
    sendSms: z.boolean().default(true),
    /**
     * And by email, to the parents who have a real address on file.
     *
     * Its own flag rather than a rider on `sendSms`, because the two channels
     * fail independently and a school with no SMS gateway but a working SMTP
     * sender is the common case, not the exotic one. Both off is legitimate:
     * the run still creates the logins and the results table is the handout.
     */
    sendEmail: z.boolean().default(true),
    /**
     * Ask them to choose their own password the next time they sign in (0639).
     * Ignored in `otp` mode, where they choose it anyway.
     */
    forceChange: z.boolean().default(false),
    /** Also tell them in the app — a bell entry and a push. Never the password. */
    sendPush: z.boolean().default(false),
    /**
     * Parents the administrator has agreed to LINK to an account that already
     * exists, rather than mint a second one for. Empty on the first submission:
     * the action reports the candidates it found and this comes back naming the
     * ones a human accepted. Mirrors `activateAccountsSchema` on the staff side.
     */
    confirmLinkIds: z.array(z.uuid()).optional(),
  })
  .refine((values) => values.guardianIds.length <= 200, {
    message: 'Activate at most 200 accounts at a time',
    path: ['guardianIds'],
  })
  .refine(
    (values) => values.passwordMode !== 'shared' || values.password.length >= 8,
    { message: 'Use at least 8 characters', path: ['password'] },
  );

export type ActivateGuardianAccountsInput = z.infer<typeof activateGuardianAccountsSchema>;

/**
 * Re-sending credentials.
 *
 * A password cannot be re-sent, because nothing anywhere can read it back — it
 * is a bcrypt hash at the auth server the moment it is set, which is the point.
 * So "resend" always means "issue a new one and send that", and the schema says
 * so by not having a field for the old one.
 */
export const resendCredentialsSchema = z
  .object({
    /*
     * The ceiling the UI already believes in.
     *
     * `parent-directory.tsx` states it outright — "activateGuardianAccountsSchema
     * caps a call at 200" — and chunks its batch at 200 BECAUSE of that. The cap
     * was never actually here, so the sentence was describing a guarantee that
     * did not exist and the chunking was the only thing enforcing it.
     *
     * That matters beyond tidiness. This is a server action: the screen is one
     * caller, not the only one. Anything sending five thousand ids in a single
     * call gets a query string no proxy will carry, and a `.in()` read that
     * PostgREST silently truncates at 1,000 — so the action would report on a
     * thousand parents and quietly ignore the rest, on a screen whose output is
     * sign-in credentials being sent to families.
     */
    guardianIds: z
      .array(z.uuid())
      .min(1, 'Select at least one parent')
      .max(200, 'Too many parents at once — the screen sends these 200 at a time'),
    passwordMode: z.enum(PASSWORD_MODES).default('otp'),
    password: z.string().optional().default(''),
    sendSms: z.boolean().default(true),
    sendEmail: z.boolean().default(true),
    /**
     * Ask them to choose their own password the next time they sign in (0639).
     * Ignored in `otp` mode, where they choose it anyway.
     */
    forceChange: z.boolean().default(false),
    /** Also tell them in the app — a bell entry and a push. Never the password. */
    sendPush: z.boolean().default(false),
  })
  .refine((values) => values.guardianIds.length <= 200, {
    message: 'Send to at most 200 parents at a time',
    path: ['guardianIds'],
  })
  .refine(
    (values) => values.passwordMode !== 'shared' || values.password.length >= 8,
    { message: 'Use at least 8 characters', path: ['password'] },
  );

export type ResendCredentialsInput = z.infer<typeof resendCredentialsSchema>;

/** Which child the portal is looking at. */
export const selectChildSchema = z.object({ childId: z.uuid() });

/** Which academic year the portal is looking at. */
export const selectAcademicYearSchema = z.object({ sessionId: z.uuid() });
