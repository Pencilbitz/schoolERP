import { z } from 'zod';

/**
 * Validation shared by the staff and parent desks on Settings → User accounts.
 *
 * A plain module, so the dialogs and the server actions parse against the same
 * object.
 */

/**
 * An administrator choosing one person's password (0639).
 *
 * `password` empty means "make one up for me". The minimum matches the batch
 * dialogs' shared-password rule, which is also Supabase's default floor.
 */
export const setAccountPasswordSchema = z
  .object({
    id: z.uuid(),
    password: z.string().trim().max(72, 'Use at most 72 characters').optional().default(''),
    forceChange: z.boolean().default(true),
    sendSms: z.boolean().default(false),
    sendEmail: z.boolean().default(false),
    sendPush: z.boolean().default(false),
  })
  .refine((values) => values.password.length === 0 || values.password.length >= 8, {
    message: 'Use at least 8 characters, or leave it empty to generate one',
    path: ['password'],
  });

export type SetAccountPasswordInput = z.input<typeof setAccountPasswordSchema>;

/** Switch many logins on or off at once. */
export const setLoginsEnabledSchema = z.object({
  ids: z
    .array(z.uuid())
    .min(1, 'Select at least one person')
    .max(1000, 'At most 1000 at a time'),
  enabled: z.boolean(),
});

export type SetLoginsEnabledInput = z.infer<typeof setLoginsEnabledSchema>;

/** Reveal the password the school issued, for the rows on screen. */
export const revealPasswordsSchema = z.object({
  kind: z.enum(['staff', 'parent']),
  ids: z.array(z.uuid()).min(1).max(1000),
});
