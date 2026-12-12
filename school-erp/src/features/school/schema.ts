import { z } from 'zod';

/**
 * Schemas for the school and personal profile forms.
 *
 * Separate from `actions.ts` because that module is `'use server'`, and such a
 * module may export only async functions — anything else is replaced by
 * `undefined` on the client, so `zodResolver(schoolProfileSchema)` throws
 * "Invalid input: not a Zod schema" the moment the form mounts. Every feature
 * in this codebase keeps its schemas in a `schema.ts` sibling for that reason.
 */

/** Trimmed, capped, and `''` folded to null so a cleared box empties the column. */
const optionalText = (max: number) =>
  z
    .union([z.string().trim().max(max), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null);

const optionalPhone = z
  .union([
    z
      .string()
      .trim()
      .max(20)
      .regex(/^[0-9+\-\s()]*$/, 'Enter a valid phone number'),
    z.literal(''),
  ])
  .optional()
  .nullable()
  .transform((value) => value || null);

/**
 * A website, accepted the way it is written and stored the way it is used.
 *
 * Schools type "www.greenwood.edu.in". Every consumer — the sign-in page, the
 * letterhead, the parent portal footer — needs an absolute URL to put in an
 * `href`, and a bare host in one renders as a link to a path on this app. So a
 * missing scheme is added rather than rejected, and `schools_website_format`
 * (0226) holds the invariant at the far end.
 */
const websiteField = z
  .union([z.string().trim().max(200), z.literal('')])
  .optional()
  .nullable()
  .transform((value) => {
    const raw = value?.trim();
    if (!raw) return null;
    return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  })
  .refine((value) => value === null || /^https?:\/\/[^\s.]+\.[^\s]+$/.test(value), {
    message: 'Enter a valid website, e.g. www.yourschool.edu.in',
  });

/**
 * The school's own record.
 *
 * ── What is not here ───────────────────────────────────────────────────────
 * `code` is fixed: staff sign in with it, so changing it would lock out every
 * existing account. `subdomain` is not a school's to set at all — the sign-in
 * address is issued by the platform, which is the only side that can check the
 * name is free, add it to the deployment and get a certificate for it. The
 * operator console writes it; this screen shows the resulting domain read-only.
 *
 * `academic_year` is gone (0226). It was a hand-typed label — "2025-2026" — for
 * a fact the `academic_sessions` table already holds, actively, with dates on
 * it; every screen and every printed document reads the session, and the string
 * on the school row only ever drifted out of date and then contradicted them.
 * The column survives for rows that still carry one; nothing writes it.
 *
 * `board` is gone too, replaced by `boards`. See `boards.ts`.
 */
export const schoolProfileSchema = z.object({
  name: z.string().trim().min(2, 'School name is required').max(120),

  /**
   * Affiliations, in priority order — the first is the primary one, and it is
   * what the trigger in 0226 mirrors into the legacy `board` scalar that the
   * sign-in page and the platform console still read.
   */
  boards: z
    .array(z.string().trim().min(1).max(60))
    .max(6, 'Six affiliations is already more than any school has')
    .default([])
    .transform((values) => {
      // Case-insensitive de-duplication, first spelling wins. The database
      // trigger does this too; doing it here as well is what lets the picker
      // show the school what it is about to save.
      const seen = new Set<string>();
      return values.filter((value) => {
        const key = value.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }),
  affiliation_no: optionalText(60),

  address: optionalText(300),
  city: optionalText(80),
  state: optionalText(80),
  pincode: optionalText(12),
  country: optionalText(80),

  phone: optionalPhone,
  alternate_phone: optionalPhone,
  email: z
    .union([z.email('Enter a valid email'), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null),
  website: websiteField,

  /**
   * The header this school's SMS goes out as.
   *
   * Only its SHAPE is checked, deliberately. Whether a header actually delivers
   * is decided on the DLT portal, against the entity that owns the gateway
   * account — and an unregistered one is dropped by the carrier with no error
   * anywhere. A regex that pretended to validate that would be worse than this
   * one, because it would look like the question had been answered.
   *
   * 3..11 rather than exactly 6: six is the Indian DLT norm, but non-Indian
   * routes take alphanumeric headers up to eleven, and a school on one of those
   * must not be refused by a rule written for a country it does not send in.
   */
  sms_sender_id: z
    .union([
      z
        .string()
        .trim()
        .min(3, 'A sender ID is at least 3 characters')
        .max(11, 'Most gateways cap the sender ID at 11 characters'),
      z.literal(''),
    ])
    .optional()
    .nullable()
    .transform((value) => value || null),

  /**
   * This school's own header for login, OTP and password-reset SMS (0492).
   *
   * BLANK IS THE DEFAULT AND THE RIGHT ANSWER for almost every school: those
   * messages then go out on the platform's own registered header, which is what
   * lets a school that has not been through the DLT process at all still send
   * somebody a way back into their account. A school that HAS its own entity
   * fills this in and its own registration is used instead.
   *
   * The presence of the value is the switch, so there is no boolean to get out
   * of step with it — a school cannot end up saying "use my own" while having
   * no header to use, which is a state that sends nothing and reads as
   * configured. Same shape rule as the field above, and for the same reasons.
   */
  auth_sms_sender_id: z
    .union([
      z
        .string()
        .trim()
        .min(3, 'A sender ID is at least 3 characters')
        .max(11, 'Most gateways cap the sender ID at 11 characters'),
      z.literal(''),
    ])
    .optional()
    .nullable()
    .transform((value) => value || null),
});

export type SchoolProfileInput = z.input<typeof schoolProfileSchema>;
export type SchoolProfileValues = z.output<typeof schoolProfileSchema>;

/** Every authenticated tenant user may update their own display details. */
export const myProfileSchema = z.object({
  full_name: z.string().trim().min(2, 'Enter your name').max(120),
  phone: z
    .string()
    .trim()
    .max(20)
    .regex(/^[0-9+\-\s()]*$/, 'Enter a valid phone number')
    .optional()
    .nullable(),
});

export type MyProfileInput = z.infer<typeof myProfileSchema>;
