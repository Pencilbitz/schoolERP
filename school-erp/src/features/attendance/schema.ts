import { z } from 'zod';

import { emailField } from '@/lib/validation/primitives';
import { schoolToday } from '@/lib/school-time';
import {
  RESERVED_CODES,
  STAFF_COUNTS_AS,
  STUDENT_COUNTS_AS,
} from '@/features/attendance/status-types';

/**
 * Attendance register schemas.
 *
 * Kept out of `actions.ts` because that module is `'use server'` and may export
 * only async functions — a schema exported from it arrives at the client as
 * `undefined`, and `zodResolver(undefined)` throws when the register mounts.
 */

export const attendanceEntrySchema = z.object({
  student_id: z.uuid(),
  status: z.enum(['present', 'absent', 'late', 'leave', 'holiday']),
  /**
   * One of the school's own statuses (0627), when one was picked. The server
   * re-reads what it counts as rather than trusting `status` beside it.
   */
  status_type_id: z.uuid().nullable().optional(),
  remark: z.union([z.string().trim().max(200), z.literal(''), z.null()]).optional(),
});

export const saveAttendanceSchema = z.object({
  academic_session_id: z.uuid(),
  class_name: z.string().trim().min(1, 'Pick a class'),
  section: z.union([z.string().trim(), z.literal(''), z.null()]).optional(),
  /**
   * `schoolToday()` and NOT `new Date().toISOString()`.
   *
   * The register offers the school's own date — the page gets it from the same
   * helper — while `toISOString` reads UTC. Between midnight and half past five
   * in the morning IST those are different days, so the guard called the date
   * the screen was showing "the future" and Save answered "Please correct the
   * highlighted fields" with nothing highlighted. Every night, for five and a
   * half hours, on all four of the registers in this file.
   *
   * Reproduced 2026-09-18 at 00:20 IST: the register was marking 18 September
   * and the refinement was comparing it against 17 September.
   */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date')
    .refine((value) => value <= schoolToday(), {
      message: 'Attendance cannot be marked for a future date',
    }),
  entries: z.array(attendanceEntrySchema).min(1, 'Nothing to save').max(500),
});

export type SaveAttendanceInput = z.infer<typeof saveAttendanceSchema>;

export const loadRegisterSchema = z.object({
  academic_session_id: z.uuid(),
  class_name: z.string().trim().min(1),
  section: z.union([z.string().trim(), z.literal(''), z.null()]).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/* -------------------------------------------------------------------------- */
/* Closing a day                                                              */
/* -------------------------------------------------------------------------- */

/**
 * On a biometric register the absentees are the children who never punched, and
 * only a person knows the day is over — at 09:05 a missing punch is a late bus.
 * So the close is asked for, with a date on it, and refuses a future one before
 * the database has to.
 */
export const closeDaySchema = z.object({
  /**
   * Required, because closing a day WRITES.
   *
   * The close sweeps every child in the class who has no answer yet and marks
   * them absent. `class_name` is a string rather than a key into `classes`, so
   * a school in its second year has two UKGs under one name and the sweep took
   * both — inventing an absence in next year's register for a date in this
   * one. Every other loader on this screen already knows which year it is on;
   * the one action that manufactures rows was the one not saying.
   */
  academic_session_id: z.uuid(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date')
    .refine((value) => value <= schoolToday(), {
      message: 'A day cannot be closed before it has happened',
    }),
  class_name: z.union([z.string().trim(), z.literal(''), z.null()]).optional(),
  section: z.union([z.string().trim(), z.literal(''), z.null()]).optional(),
});

/* -------------------------------------------------------------------------- */
/* Declaring a holiday                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The school was shut on this day.
 *
 * ── Why the scope is asked for and not assumed ─────────────────────────────
 * The register on screen is one class, and a holiday almost never is — so
 * defaulting to the loaded class would mean twelve trips round the class picker
 * for one announcement, which is how a day ends up half declared. But it cannot
 * simply be school-wide either: a school that shuts the primary wing for a
 * fumigation and teaches the rest has a real, narrower claim to make.
 *
 * So the caller states which it means. `school` ignores `class_name` entirely;
 * `class` requires one, because a class-scoped holiday with no class is the
 * school-wide one spelt in a way the reader cannot tell apart.
 */
export const markHolidaySchema = z
  .object({
    academic_session_id: z.uuid(),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date')
      .refine((value) => value <= schoolToday(), {
        message: 'A day cannot be marked a holiday before it has happened',
      }),
    scope: z.enum(['school', 'class']),
    class_name: z.union([z.string().trim(), z.literal(''), z.null()]).optional(),
    section: z.union([z.string().trim(), z.literal(''), z.null()]).optional(),
  })
  .refine((value) => value.scope === 'school' || Boolean(value.class_name), {
    message: 'Pick a class',
    path: ['class_name'],
  });

export type MarkHolidayInput = z.input<typeof markHolidaySchema>;

/* -------------------------------------------------------------------------- */
/* The terminals                                                              */
/* -------------------------------------------------------------------------- */

export const deviceSchema = z.object({
  /**
   * Printed on the box, and unique across the system — a terminal offers
   * nothing else to route on, so two schools with the same serial would file
   * each other's people.
   */
  serial_no: z.string().trim().min(1, 'The serial is printed on the device').max(60),
  label: z.string().trim().min(1, 'Say where this platform is').max(80),
  is_active: z.boolean().default(true),
});

export type DeviceInput = z.input<typeof deviceSchema>;

/**
 * What a terminal is told to do, as the office sets it.
 *
 * The bounds match 0097's check constraints deliberately, not approximately. A
 * form that allowed a value the database refuses turns a clear sentence into a
 * constraint name; a form that refused one the database allows silently removes
 * a setting somebody needs.
 *
 * `timezone_offset` is the one that carries a real risk. Empty means "leave the
 * terminal on whatever it was set to at the wall", which is the right answer for
 * almost everybody — the device clock decides which DAY a punch belongs to, so a
 * wrong offset moves a whole afternoon onto the wrong date.
 */
export const deviceOptionsSchema = z.object({
  poll_seconds: z.coerce
    .number()
    .int()
    .min(1, 'A platform must call in at least once an hour')
    .max(3600, 'Longer than an hour and queued work never arrives'),
  error_delay_seconds: z.coerce
    .number()
    .int()
    .min(5, 'Retrying faster than this hammers the link')
    .max(3600),
  transaction_interval: z.coerce.number().int().min(1).max(1440),
  realtime: z.boolean().default(true),
  accept_user_sync: z.boolean().default(true),
  timezone_offset: z
    .union([z.coerce.number().min(-12).max(14), z.literal(''), z.null()])
    .optional(),
});

export type DeviceOptionsInput = z.input<typeof deviceOptionsSchema>;

/**
 * Who to put on the terminals — and nothing about the number.
 *
 * ── Why `device_pin` is gone ───────────────────────────────────────────────
 * It used to be a required field here, and it was the wrong question. The PIN
 * is scarce, flat and meaningless: its only requirement is that it is free, on
 * both this school's enrolments AND on whatever the hardware is already
 * holding — which no person at a keyboard can check. A school with ninety staff
 * was being asked to invent ninety numbers and keep them unique by hand.
 *
 * 0264 allocates it instead, in the database, where both sides are visible in
 * one transaction. The form asks only who.
 */
export const enrolmentSchema = z
  .object({
    subject: z.enum(['staff', 'student']),
    staff_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    student_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  })
  .refine((values) => (values.subject === 'staff' ? Boolean(values.staff_id) : Boolean(values.student_id)), {
    message: 'Choose who this belongs to',
    path: ['subject'],
  });

export type EnrolmentInput = z.input<typeof enrolmentSchema>;

/**
 * The standing rule for which people belong on the terminals.
 *
 * An empty `staff_group_id` is a real answer, not a missing one — it means the
 * whole active roll. The select renders it as an explicit choice for exactly
 * that reason: "Everybody on the staff roll" is something an office picks, and
 * a blank that happens to mean the same thing is something it picks by accident.
 */
export const syncSettingsSchema = z.object({
  staff_group_id: z.union([z.uuid(), z.literal('__all__')]),
  auto_enrol: z.boolean().default(true),
  revoke_on_exit: z.boolean().default(true),
  pin_start: z.coerce
    .number()
    .int()
    .min(1, 'Numbering starts at 1 or higher')
    .max(999999, 'Most platforms refuse a PIN longer than six digits'),
  /**
   * How many fingers one person may hold. One, unless a school says otherwise.
   *
   * A face is not counted here and never has been: somebody may be recognised
   * by a face AND a finger, which is the combination worth having. What 0265
   * caps is the number of FINGERS, because that is the credential a keypad will
   * happily hand somebody ten of.
   */
  fingerprint_limit: z.coerce
    .number()
    .int()
    .min(1, 'Everybody needs at least one')
    .max(10, 'A platform stores ten fingers per person at the most')
    .default(1),
  enforce_fingerprint_limit: z.boolean().default(true),
});

export type SyncSettingsInput = z.input<typeof syncSettingsSchema>;

/* -------------------------------------------------------------------------- */
/* Staff attendance                                                           */
/* -------------------------------------------------------------------------- */

/**
 * `present` is absent from this list on purpose. Present is what having a punch
 * MEANS — 0085's words — so it is never something the office types. What the
 * office states is the days the hardware said nothing about.
 */
export const staffDaySchema = z.object({
  staff_id: z.uuid(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date')
    .refine((value) => value <= schoolToday(), {
      message: 'A day cannot be marked before it has happened',
    }),
  status: z.enum(['absent', 'leave', 'holiday']),
  remark: z.union([z.string().trim().max(200), z.literal(''), z.null()]).optional(),
});

/**
 * A correction keyed by hand.
 *
 * It is a punch like any other and lands in the same append-only table: the
 * original stays readable, this one supersedes it, and the change has an
 * author. That is why there is no "edit punch" schema anywhere in this file.
 */
export const manualPunchSchema = z.object({
  subject: z.enum(['staff', 'student']),
  person_id: z.uuid(),
  /** Local wall-clock, as the office reads it off a sign-in sheet. */
  punched_at: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Give a date and a time'),
  punch_type: z.enum(['in', 'out', 'break_out', 'break_in', 'unknown']).default('unknown'),
  note: z.string().trim().min(1, 'Say why this was keyed by hand').max(200),
});

export type ManualPunchInput = z.input<typeof manualPunchSchema>;

/* -------------------------------------------------------------------------- */
/* Emailing the monthly report                                                */
/* -------------------------------------------------------------------------- */

/** Capped at 28 so the schedule never silently skips February. */
export const attendanceReportScheduleSchema = z.object({
  recipients: z.array(emailField).min(1, 'Add at least one recipient').max(20),
  day_of_month: z.coerce.number().int().min(1).max(28),
  is_enabled: z.boolean().default(true),
});

export type AttendanceReportScheduleInput = z.input<typeof attendanceReportScheduleSchema>;

/* -------------------------------------------------------------------------- */
/* Marking the staffroom by hand                                              */
/* -------------------------------------------------------------------------- */

/**
 * A staff register marked the way the student one is: everybody at once.
 *
 * `present` is accepted here and refused by `staffDaySchema` above, and the
 * difference is deliberate rather than an oversight. That schema serves the row
 * menu on the biometric day view, where a punch is the evidence and typing
 * "present" beside a terminal that saw nothing would be the office overruling
 * the hardware. This one serves a school that has no terminal at all — for
 * whom staff attendance is otherwise a column of "no record" forever, because
 * the only thing that can ever write `present` is a device they do not own.
 *
 * What keeps it honest is that the two stay tellable apart: a hand-marked day
 * carries `punches = 0` and a `marked_by`, a recorded one carries punches and
 * a first_in. Both screens print which is which, so nobody reads a stated
 * present as a proven one.
 */
export const staffRegisterEntrySchema = z.object({
  staff_id: z.uuid(),
  status: z.enum(['present', 'absent', 'leave', 'holiday']),
  /** One of the school's own staff statuses (0627). See `attendanceEntrySchema`. */
  status_type_id: z.uuid().nullable().optional(),
  remark: z.union([z.string().trim().max(200), z.literal(''), z.null()]).optional(),
});

export const saveStaffRegisterSchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date')
    .refine((value) => value <= schoolToday(), {
      message: 'Attendance cannot be marked for a future date',
    }),
  entries: z.array(staffRegisterEntrySchema).min(1, 'Nothing to save').max(500),
});

export type SaveStaffRegisterInput = z.infer<typeof saveStaffRegisterSchema>;

/* -------------------------------------------------------------------------- */
/* Which days of a month are already marked                                   */
/* -------------------------------------------------------------------------- */

/**
 * The month a picker is showing, for the class it is showing it for.
 *
 * A month rather than a date range because that is the unit the grid draws, and
 * letting a caller ask for an arbitrary span would invite "the last 400 days"
 * from a screen that only ever renders 42 cells.
 */
export const markedDaysSchema = z.object({
  academic_session_id: z.uuid(),
  class_name: z.string().trim().min(1),
  section: z.union([z.string().trim(), z.literal(''), z.null()]).optional(),
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Use a month like 2026-08'),
});

/* -------------------------------------------------------------------------- */
/* The school's own statuses — 0627                                           */
/* -------------------------------------------------------------------------- */

const statusTypeFields = {
  name: z
    .string()
    .trim()
    .min(2, 'Give it a name, like “On Duty”')
    .max(40, 'Keep it under 40 characters'),
  /**
   * Upper-cased before it is checked, so "od" is accepted as "OD" rather than
   * refused for being lower case — the register prints it upper-case anyway.
   */
  code: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(
      z
        .string()
        .regex(/^[A-Z0-9]{1,4}$/, 'One to four letters or digits, like OD')
        .refine((value) => !(RESERVED_CODES as readonly string[]).includes(value), {
          message: 'P, A, L, V, LV and H already mean the built-in statuses',
        }),
    ),
  description: z
    .union([z.string().trim().max(200), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null),
  /**
   * How much of a present day it is worth (0630), as the select holds it. Only
   * read for a status that counts as present or late — absent and leave are
   * 0% by definition, and the action stores 0 for them whatever this says.
   */
  attendance_value: z.enum(['1', '0.5'], 'Pick how much of a day it is'),
};

export const studentStatusTypeSchema = z.object({
  ...statusTypeFields,
  counts_as: z.enum(STUDENT_COUNTS_AS, 'Pick what it counts as'),
});

export const staffStatusTypeSchema = z.object({
  ...statusTypeFields,
  counts_as: z.enum(STAFF_COUNTS_AS, 'Pick what it counts as'),
});

export type StudentStatusTypeInput = z.input<typeof studentStatusTypeSchema>;
export type StaffStatusTypeInput = z.input<typeof staffStatusTypeSchema>;

export const statusTypeIdSchema = z.object({ id: z.uuid() });
