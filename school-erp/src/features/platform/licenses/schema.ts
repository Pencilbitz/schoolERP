import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max).nullish().or(z.literal(''));
const optionalIsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.')
  .nullish()
  .or(z.literal(''));

const seats = z
  .number({ error: 'Enter a seat count.' })
  .int('Seats must be a whole number.')
  .min(0, 'Seats cannot be negative.')
  .max(1_000_000, 'That seat count looks wrong.');

export const issueLicenseSchema = z
  .object({
    schoolId: z.uuid(),
    seats,
    overSeatPolicy: z.enum(['warn', 'block']),
    expiresOn: optionalIsoDate,
    /*
      Grace is a number of days, not a date, because it is a POLICY rather than
      an event — "fourteen days after whenever this expires" survives a renewal,
      and a date does not.
    */
    graceDays: z
      .number()
      .int('Grace must be a whole number of days.')
      .min(0, 'Grace cannot be negative.')
      .max(365, 'More than a year of grace is not grace.'),
    notes: text(1000),
  })
  .refine((v) => !v.expiresOn || v.expiresOn >= new Date().toISOString().slice(0, 10), {
    message: 'A new licence cannot expire in the past.',
    path: ['expiresOn'],
  });
export type IssueLicenseInput = z.infer<typeof issueLicenseSchema>;

export const updateLicenseSchema = z.object({
  id: z.uuid(),
  seats,
  overSeatPolicy: z.enum(['warn', 'block']),
  expiresOn: optionalIsoDate,
  graceDays: z
    .number()
    .int('Grace must be a whole number of days.')
    .min(0, 'Grace cannot be negative.')
    .max(365, 'More than a year of grace is not grace.'),
  notes: text(1000),
});
export type UpdateLicenseInput = z.infer<typeof updateLicenseSchema>;

/**
 * Suspend, resume, revoke.
 *
 * `revoke` demands a reason and the others do not, because revoking is the one
 * that cannot be undone — the unique index only lets one live licence exist per
 * school, so a revoked licence is replaced by issuing a new one, and six months
 * later the only record of why is whatever was typed here.
 */
export const changeLicenseStatusSchema = z
  .object({
    id: z.uuid(),
    action: z.enum(['suspend', 'resume', 'revoke']),
    reason: text(500),
  })
  .refine(
    (v) => v.action !== 'revoke' || Boolean(v.reason && v.reason.trim().length >= 5),
    { message: 'Say why it is being revoked, in at least 5 characters.', path: ['reason'] },
  );
export type ChangeLicenseStatusInput = z.infer<typeof changeLicenseStatusSchema>;

export const addLicenseNoteSchema = z.object({
  id: z.uuid(),
  note: z.string().trim().min(3, 'Write at least a few words.').max(500),
});
