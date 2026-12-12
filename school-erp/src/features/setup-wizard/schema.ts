import { z } from 'zod';

/**
 * The first-run set-up wizard. Steps the school already has (an academic
 * year, classes, terms) are not asked again, so each is optional here and the
 * action fills only what is missing.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.');

const optional = (max: number) =>
  z
    .union([z.string().trim().max(max), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null);

export const setupWizardSchema = z
  .object({
    school: z.object({
      board: z.string().trim().min(2, 'Which board?').max(60),
      address: z.string().trim().min(3, 'The school address.').max(500),
      city: optional(80),
      state: optional(80),
      pincode: z
        .union([z.string().trim().regex(/^\d{6}$/, 'A PIN code is six digits.'), z.literal('')])
        .optional()
        .nullable()
        .transform((value) => value || null),
      phone: z
        .string()
        .trim()
        .min(6, 'The school phone number.')
        .max(20)
        .regex(/^[0-9+\-\s()]*$/, 'Enter a valid phone number.'),
      email: z.union([z.email('Enter a valid email.'), z.literal('')]).optional().nullable().transform((v) => v || null),
      website: optional(160),
    }),
    year: z
      .object({
        name: z.string().trim().min(4, 'Name the academic year, e.g. 2026-27.').max(40),
        start: isoDate,
        end: isoDate,
      })
      .refine((value) => value.end > value.start, { message: 'The year has to end after it starts.', path: ['end'] })
      .optional(),
    classes: z
      .array(
        z.object({
          name: z.string().trim().min(1, 'A class needs a name.').max(40),
          sections: z.array(z.string().trim().min(1).max(20)).max(26),
        }),
      )
      .max(40)
      .optional(),
    terms: z
      .array(
        z.object({
          name: z.string().trim().min(1, 'A term needs a name.').max(40),
          start: z.string().optional(),
          end: z.string().optional(),
        }),
      )
      .max(6)
      .optional(),
    me: z.object({
      fullName: z.string().trim().min(2, 'Enter your name.').max(120),
      phone: z
        .string()
        .trim()
        .max(20)
        .regex(/^[0-9+\-\s()]*$/, 'Enter a valid phone number.')
        .optional()
        .nullable(),
    }),
  })
  .superRefine((value, ctx) => {
    const names = (value.classes ?? []).map((entry) => entry.name.toLowerCase());
    if (new Set(names).size !== names.length) {
      ctx.addIssue({ code: 'custom', path: ['classes'], message: 'Two classes have the same name.' });
    }
  });

export type SetupWizardInput = z.input<typeof setupWizardSchema>;
