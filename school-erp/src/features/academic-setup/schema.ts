import { z } from 'zod';

/**
 * Phase 1 master data.
 *
 * Every schema's INPUT is the form's value shape (that is what `RecordManager`
 * binds to), so optional text uses `'' → null` transforms rather than making
 * the field nullable in the form itself.
 */

const optionalText = (max: number) =>
  z
    .union([z.string().trim().max(max), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null);

const requiredDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/* -------------------------------------------------------------------------- */
/* Organisation                                                                */
/* -------------------------------------------------------------------------- */

/*
 * Terms moved to `term-schema.ts` in 0225, where the class mapping and the
 * code live. Streams and curricula were removed with their screens.
 */

export const houseSchema = z.object({
  name: z.string().trim().min(1, 'House name is required').max(60),
  code: optionalText(10),
  color: z.string().regex(HEX, 'Use a hex colour like #4f46e5'),
  motto: optionalText(120),
  head_staff_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  sort_order: z.coerce.number<number>().int().min(0).default(0),
});

export type HouseInput = z.input<typeof houseSchema>;

export const subjectSchema = z.object({
  name: z.string().trim().min(1, 'Subject name is required').max(80),
  code: optionalText(12),
  subject_type: z.enum(['core', 'elective', 'language', 'co_scholastic', 'non_scholastic']),
  is_graded: z.boolean().default(true),
  is_active: z.boolean().default(true),
  sort_order: z.coerce.number<number>().int().min(0).default(0),
});

export type SubjectInput = z.input<typeof subjectSchema>;

/**
 * A subject, and the classes that will study it — asked together.
 *
 * ── Why the classes are part of creating a subject ────────────────────────
 * Because a subject with no class studies nothing. `subjects` is a name list;
 * `class_subjects` is the row the mark sheet, the timetable and the report card
 * all hang off, and until one exists the subject somebody has just created is
 * invisible on every screen they would go looking for it on. That gap is the
 * commonest way a setup stalls: a school types thirteen subjects, opens the
 * exam builder, and finds nothing.
 *
 * So the class list is a tick list on the creation form. Ticking nothing is
 * still allowed and still means something — a subject defined now and allocated
 * later, which is how a school that runs its mapping separately works — but the
 * question is asked, once, where the answer is cheap.
 */
export const subjectWithClassesSchema = subjectSchema.extend({
  class_ids: z.array(z.uuid()).max(80).default([]),
});

export type SubjectWithClassesInput = z.input<typeof subjectWithClassesSchema>;

/**
 * The printed order of one class's subjects.
 *
 * The whole list is sent, in order, rather than "move this one up". The screen
 * reorders locally and saves the result, so two people dragging the same class
 * cannot interleave into an order neither of them chose, and pressing Save
 * twice changes nothing the second time.
 */
export const classSubjectOrderSchema = z.object({
  class_id: z.uuid(),
  ordered_ids: z.array(z.uuid()).min(1).max(200),
});

export type ClassSubjectOrderInput = z.input<typeof classSubjectOrderSchema>;

export const subjectGroupSchema = z
  .object({
    name: z.string().trim().min(1, 'Group name is required').max(80),
    stream_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
    description: optionalText(200),
    min_choices: z.coerce.number<number>().int().min(0).max(20).default(0),
    max_choices: z
      .union([z.coerce.number<number>().int().min(0).max(20), z.literal(''), z.null()])
      .optional()
      .transform((v) => (v === '' || v == null ? null : Number(v))),
  })
  .refine(
    (values) => values.max_choices == null || values.max_choices >= values.min_choices,
    { message: 'Maximum choices cannot be below the minimum', path: ['max_choices'] },
  );

export type SubjectGroupInput = z.input<typeof subjectGroupSchema>;

export const classSubjectSchema = z
  .object({
    class_id: z.uuid('Pick a class'),
    subject_id: z.uuid('Pick a subject'),
    section_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
    staff_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
    academic_session_id: z
      .union([z.uuid(), z.literal(''), z.null()])
      .optional()
      .transform((v) => v || null),
    is_elective: z.boolean().default(false),
    max_marks: z.coerce.number<number>().min(0).max(1000).default(100),
    pass_marks: z.coerce.number<number>().min(0).max(1000).default(35),
    weekly_periods: z.coerce.number<number>().int().min(0).max(40).default(0),
    sort_order: z.coerce.number<number>().int().min(0).default(0),
  })
  .refine((values) => values.pass_marks <= values.max_marks, {
    message: 'Pass marks cannot exceed the maximum',
    path: ['pass_marks'],
  });

export type ClassSubjectInput = z.input<typeof classSubjectSchema>;

/* -------------------------------------------------------------------------- */
/* Calendar                                                                    */
/* -------------------------------------------------------------------------- */

const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export const periodSchema = z
  .object({
    name: z.string().trim().min(1, 'Period name is required').max(40),
    start_time: z.string().regex(TIME, 'Use a 24-hour time like 09:30'),
    end_time: z.string().regex(TIME, 'Use a 24-hour time like 10:15'),
    is_break: z.boolean().default(false),
    sort_order: z.coerce.number<number>().int().min(0).default(0),
  })
  .refine((values) => values.start_time < values.end_time, {
    message: 'The period must end after it starts',
    path: ['end_time'],
  });

export type PeriodInput = z.input<typeof periodSchema>;

export const holidaySchema = z
  .object({
    name: z.string().trim().min(1, 'Give the holiday a name').max(80),
    start_date: requiredDate,
    end_date: requiredDate,
    holiday_type: z.enum(['holiday', 'vacation', 'exam', 'event', 'optional']),
    academic_session_id: z
      .union([z.uuid(), z.literal(''), z.null()])
      .optional()
      .transform((v) => v || null),
    description: optionalText(200),
  })
  .refine((values) => values.start_date <= values.end_date, {
    message: 'The end date cannot fall before the start date',
    path: ['end_date'],
  });

export type HolidayInput = z.input<typeof holidaySchema>;

/** The whole week is saved at once, so the form value is an array. */
export const workingDaysSchema = z.object({
  days: z
    .array(
      z.object({
        weekday: z.coerce.number<number>().int().min(0).max(6),
        is_working: z.boolean(),
        is_half_day: z.boolean(),
      }),
    )
    .length(7, 'All seven weekdays must be present'),
});

export type WorkingDaysInput = z.infer<typeof workingDaysSchema>;

/* -------------------------------------------------------------------------- */
/* Timetable                                                                   */
/* -------------------------------------------------------------------------- */

export const timetableEntrySchema = z.object({
  section_id: z.uuid(),
  class_id: z.uuid(),
  period_id: z.uuid(),
  academic_session_id: z
    .union([z.uuid(), z.literal(''), z.null()])
    .optional()
    .transform((v) => v || null),
  weekday: z.coerce.number<number>().int().min(0).max(6),
  subject_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  staff_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  room: optionalText(40),
});

export type TimetableEntryInput = z.input<typeof timetableEntrySchema>;

export const rollNumberSchema = z.object({
  class_name: z.string().trim().min(1, 'Pick a class'),
  section: z.string().trim().min(1, 'Pick a section'),
  order: z.enum(['name', 'admission', 'dob']),
  /**
   * Which year to renumber.
   *
   * Not optional by accident. The classes screen keeps its own session picker
   * and defaults to the year the sidebar is on — configuring next year while
   * this one runs is the normal case — so a caller that let the server pick
   * "the active session" would renumber the year the user is NOT looking at,
   * silently, and there is no undo for that.
   *
   * Absent still means the active session, which is what the RPC has always
   * done when handed a null.
   */
  academic_session_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
});

export type RollNumberInput = z.infer<typeof rollNumberSchema>;
