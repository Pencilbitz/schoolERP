import { z } from 'zod';

import { MAX_OCCURRENCES } from '@/features/calendar/constants';

/**
 * What the calendar form submits.
 *
 * The INPUT shape is the form's value shape — empty strings rather than nulls,
 * arrays of ids for the two audience pickers — because that is what the dialog
 * binds to. The transforms turn it into what the tables take.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');

const optionalDate = z
  .union([isoDate, z.literal(''), z.null()])
  .optional()
  .transform((value) => value || null);

const nullableId = z
  .union([z.uuid(), z.literal(''), z.null()])
  .optional()
  .transform((value) => value || null);

export const EVENT_TYPE_VALUES = [
  'holiday',
  'vacation',
  'exam',
  'event',
  'optional',
  'academic',
  'sports',
  'cultural',
  'meeting',
  'activity',
  'other',
] as const;

export const RECURRENCE_VALUES = ['none', 'weekly', 'monthly', 'yearly'] as const;

export const calendarEventSchema = z
  .object({
    name: z.string().trim().min(1, 'Give the event a name').max(80),
    holiday_type: z.enum(EVENT_TYPE_VALUES),
    start_date: isoDate,
    end_date: isoDate,
    /**
     * Six digits only, though the database would take three.
     * `#f00` and `#ff0000` are the same colour and storing both makes two rows
     * that look identical compare unequal, which shows up as a legend with the
     * same swatch twice.
     */
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Pick a colour, or type one like #22c55e'),
    /** The switch, not the type. See `constants.ts`. */
    closes_school: z.boolean().default(false),
    recurrence: z.enum(RECURRENCE_VALUES).default('none'),
    recurrence_until: optionalDate,
    academic_session_id: nullableId,
    description: z
      .union([z.string().trim().max(300), z.literal('')])
      .optional()
      .nullable()
      .transform((value) => value || null),
    /** Empty means the whole school — that is the meaning, not a missing answer. */
    class_ids: z.array(z.uuid()).default([]),
    department_ids: z.array(z.uuid()).default([]),
    /**
     * Leave only: the working-day events on its dates that the person ticked
     * "remove" for, by row id. The ids, not a yes/no, so the server removes
     * exactly what the person was shown — an event added since is refused
     * rather than swept up with the rest. Not a column.
     */
    remove_event_ids: z.array(z.uuid()).max(500).default([]),
  })
  .refine((values) => values.start_date <= values.end_date, {
    message: 'The end date cannot fall before the start date',
    path: ['end_date'],
  })
  .refine((values) => values.recurrence === 'none' || Boolean(values.recurrence_until), {
    message: 'A repeating event needs a date to repeat until',
    path: ['recurrence_until'],
  })
  .refine(
    (values) =>
      values.recurrence === 'none' ||
      !values.recurrence_until ||
      values.recurrence_until >= values.start_date,
    { message: 'Repeat until a date on or after the first one', path: ['recurrence_until'] },
  );

export type CalendarEventInput = z.input<typeof calendarEventSchema>;
export type CalendarEventValues = z.output<typeof calendarEventSchema>;

/**
 * One row of an uploaded sheet, after the columns have been matched.
 *
 * Deliberately separate from the form schema: the file carries class and
 * department NAMES (nobody types a uuid into a spreadsheet) and a type spelled
 * however the school spells it, so the resolution happens in `import.ts` and
 * this is only the shape it produces.
 */
export const calendarImportRowSchema = z.object({
  name: z.string().trim().min(1).max(80),
  holiday_type: z.enum(EVENT_TYPE_VALUES),
  start_date: isoDate,
  end_date: isoDate,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  closes_school: z.boolean(),
  recurrence: z.enum(RECURRENCE_VALUES),
  recurrence_until: z.union([isoDate, z.null()]),
  description: z.union([z.string().trim().max(300), z.null()]),
  class_ids: z.array(z.uuid()),
  department_ids: z.array(z.uuid()),
});

export type CalendarImportRow = z.infer<typeof calendarImportRowSchema>;

/** What the commit action accepts: rows already validated in the browser. */
export const calendarImportSchema = z.object({
  rows: z
    .array(calendarImportRowSchema)
    .min(1, 'There is nothing to import')
    .max(MAX_OCCURRENCES * 4, 'That is more rows than one upload should carry'),
  academic_session_id: nullableId,
});

export type CalendarImportInput = z.input<typeof calendarImportSchema>;
