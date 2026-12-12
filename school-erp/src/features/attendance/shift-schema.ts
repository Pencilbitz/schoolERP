import { z } from 'zod';

/**
 * Shift schemas — 0382.
 *
 * A separate module from `schema.ts` for the same reason that one exists: the
 * action files are `'use server'` and may export only async functions, so a
 * schema exported beside its action reaches the client as `undefined` and
 * `zodResolver(undefined)` throws the moment the form mounts.
 */

/** `09:00` or `09:00:00` — what a time input sends, and what Postgres returns. */
const timeField = (message: string) =>
  z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, message)
    .transform((value) => value.slice(0, 5));

const dateField = (message: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, message);

/**
 * Minutes, from a number input that sends `''` when cleared.
 *
 * The three thresholds are nullable and null carries meaning — "form no opinion
 * about this" — so an empty box must become null and not zero.
 *
 * `preprocess` rather than a union, and the difference is not cosmetic: a union
 * returns the FIRST branch that parses, and `z.coerce.number()` parses `''` very
 * happily as 0. Written the obvious way round, clearing "half day if late by"
 * stores nought — and nought does not mean "do not judge", it means every
 * arrival one minute past the grace is half a day's pay. The empty cases are
 * resolved before any number is reached.
 */
const optionalMinutes = z.preprocess(
  (value) => (value === '' || value === null || value === undefined ? null : value),
  z.number().int().min(0).max(1440).nullable(),
);

const requiredMinutes = (max: number) => z.coerce.number().int().min(0).max(max);

export const shiftSchema = z
  .object({
    id: z.uuid().optional(),
    name: z.string().trim().min(1, 'Give the shift a name').max(60),
    starts_at: timeField('Use a valid start time'),
    ends_at: timeField('Use a valid end time'),
    grace_in_minutes: requiredMinutes(240),
    grace_out_minutes: requiredMinutes(240),
    break_minutes: requiredMinutes(480),
    min_full_day_minutes: optionalMinutes,
    min_half_day_minutes: optionalMinutes,
    half_day_after_late_minutes: optionalMinutes,
    weekly_offs: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    is_active: z.boolean().default(true),
    is_default: z.boolean().default(false),
  })
  /*
   * Both of these are enforced by check constraints too. They are repeated here
   * so the message lands on the field that is wrong rather than arriving as a
   * toast saying a constraint was violated — the database is the guarantee, the
   * schema is the explanation.
   */
  .refine((values) => values.ends_at > values.starts_at, {
    path: ['ends_at'],
    message: 'A shift must end after it starts. Overnight shifts are not supported yet.',
  })
  .refine(
    (values) =>
      values.min_full_day_minutes === null ||
      values.min_half_day_minutes === null ||
      values.min_half_day_minutes <= values.min_full_day_minutes,
    {
      path: ['min_half_day_minutes'],
      message: 'A half day cannot ask for more time than a full one',
    },
  );

export type ShiftInput = z.input<typeof shiftSchema>;
export type ShiftValues = z.output<typeof shiftSchema>;

/**
 * Putting somebody on a shift.
 *
 * `effective_from` is required and has no default. A roster change is a
 * handover with a date on it, and letting the form quietly mean "today" is how
 * a change made on the 3rd ends up rewriting the 1st and the 2nd.
 */
/**
 * What the assign dialog itself owns — everything the user can see and change.
 *
 * `staff_ids` is deliberately NOT here. The dialog is mounted for the life of
 * the roster screen so that Radix can animate it, which means `useForm` captures
 * its defaults on the FIRST render — when nobody is ticked yet. A required
 * `staff_ids` in the form schema therefore fails validation against a stale
 * empty array on every submit, and because there is no field on screen to hang
 * the message on, the dialog simply sits there doing nothing. The selection
 * belongs to the table, so the table passes it to the action directly.
 */
export const shiftAssignmentFormSchema = z.object({
  shift_id: z.uuid('Pick a shift'),
  /**
   * `''` or null from the select means the standing answer, every day.
   *
   * Resolved before any coercion for the reason `optionalMinutes` gives at
   * length: coerced the other way round, "Every day" silently becomes
   * "Sundays only", because `Number('')` is 0 and 0 is Sunday.
   */
  weekday: z.preprocess(
    (value) => (value === '' || value === null || value === undefined ? null : value),
    z.number().int().min(0).max(6).nullable(),
  ),
  effective_from: dateField('Pick the date this takes effect'),
  note: z.union([z.string().trim().max(200), z.literal(''), z.null()]).optional(),
});

/** The form, plus the selection the table holds. What the action validates. */
export const shiftAssignmentSchema = shiftAssignmentFormSchema.extend({
  staff_ids: z.array(z.uuid()).min(1, 'Pick at least one person').max(500),
});

export type ShiftAssignmentFormInput = z.input<typeof shiftAssignmentFormSchema>;
export type ShiftAssignmentInput = z.input<typeof shiftAssignmentSchema>;

/** Ending an assignment, rather than deleting the fact that it existed. */
export const endAssignmentSchema = z.object({
  id: z.uuid(),
  effective_to: dateField('Pick the last date this applies to'),
});

/**
 * Recomputing a stretch of days after a shift was CORRECTED.
 *
 * Bounded by dates the caller names, because "recompute everything" is how a
 * mistyped shift quietly rewrites four years of attendance.
 */
export const resyncSchema = z
  .object({
    from: dateField('Pick a start date'),
    to: dateField('Pick an end date'),
    staff_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  })
  .refine((values) => values.to >= values.from, {
    path: ['to'],
    message: 'The end date is before the start date',
  });
