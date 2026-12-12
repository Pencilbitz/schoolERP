import { z } from 'zod';

import {
  documentChecklistSchema,
  type DocumentChecklistInput,
} from '@/lib/documents/checklist-schema';

const optionalText = (max = 120) =>
  z
    .union([z.string().trim().max(max), z.literal('')])
    .optional()
    .nullable();

const optionalDate = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date'), z.literal('')])
  .optional()
  .nullable();

const optionalEmail = z
  .union([z.email('Enter a valid email'), z.literal('')])
  .optional()
  .nullable();

const optionalPhone = z
  .union([z.string().trim().regex(/^[0-9+\-\s()]{6,20}$/, 'Enter a valid phone number'), z.literal('')])
  .optional()
  .nullable();

/**
 * The typed columns of a student. The long tail lives in `details`, which is
 * validated loosely here (arbitrary keys, primitive values) because its shape
 * is defined by `STUDENT_DETAIL_SECTIONS` and by each school's custom fields.
 */
export const studentSchema = z.object({
  academic_session_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  admission_no: optionalText(40),
  first_name: z.string().trim().min(1, 'First name is required').max(80),
  last_name: optionalText(80),
  gender: optionalText(20),
  dob: optionalDate,
  email: optionalEmail,
  phone: optionalPhone,
  guardian_name: optionalText(120),
  guardian_phone: optionalPhone,
  father_name: optionalText(120),
  mother_name: optionalText(120),
  /**
   * The class, and the roll within it. Neither is optional, for any school.
   *
   * A child filed under no class is missing from every list, register, mark
   * sheet and fee structure in the product; a child in a class but on no section
   * is missing from the attendance register and the class list. Both are records
   * created and immediately lost, and both were `optionalText` until now.
   *
   * Stated here rather than only in the form layout because a layout is one
   * school's arrangement and this is the whole deployment's rule — see
   * `ALWAYS_REQUIRED_FIELDS`, which is what puts the asterisk on the input and
   * the marker on the rail. This is the copy the server action and the bulk
   * importer share, and the one that holds when a payload arrives from neither.
   *
   * The message is repeated into `z.string({ error })` so that an ABSENT key
   * reads the same as an empty one. A file uploaded without the column at all
   * would otherwise be told "expected string, received undefined" on a cell the
   * importer has already, correctly, called required — two messages for one
   * empty box, one of them written for a compiler.
   */
  class_name: z
    .string({ error: 'Choose the class this student is taught in' })
    .trim()
    .min(1, 'Choose the class this student is taught in')
    .max(60),
  fee_category_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  section: z
    .string({ error: 'Choose the section this student joins' })
    .trim()
    .min(1, 'Choose the section this student joins')
    .max(20),
  /**
   * The number the child is called by in a register.
   *
   * `students.roll_no` has existed since 0015 and is read by the ID card, the
   * report card, the attendance register and the exam screens — but the only
   * way to set one was `generate_roll_numbers`, which renumbers a whole
   * class-section at once. A child admitted in November could therefore never
   * be given a roll number at all: running the bulk allotment for them would
   * renumber every classmate mid-year.
   *
   * Coerced because a number input hands back a string, and blank means "not
   * allotted" rather than zero — 0015's unique index is partial on `not null`,
   * so a school that leaves them empty is not fighting a constraint.
   */
  roll_no: z
    .union([z.coerce.number().int().min(1, 'Roll numbers start at 1').max(9999), z.literal(''), z.null()])
    .optional(),
  religion: optionalText(40),
  blood_group: optionalText(10),
  date_of_admission: optionalDate,
  status: z.enum(['active', 'inactive']).default('active'),
  // The value schema is itself `.optional()`, not just the record: a form
  // field for a key nobody has ever filled in (every existing student, for
  // any newly-added DetailField in fields.ts) is `undefined` in react-hook-
  // form's value tree the moment the field is registered — RHF builds out a
  // slot for every registered path whether or not it was ever touched. That
  // is a real, present `undefined` VALUE for an existing key, which
  // `z.union([...])` without `undefined` in it rejects outright ("expected
  // string, received undefined") even though the field is meant to be
  // optional. Matches `DetailsBag = Record<string, Json | undefined>` in
  // types/database.ts, which already allowed this.
  details: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]).optional())
    .default({}),
  custom_fields: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]).optional())
    .default({}),
});

export type StudentInput = z.input<typeof studentSchema>;
export type StudentValues = z.output<typeof studentSchema>;

/**
 * Columns the list view needs — deliberately excludes the heavy JSONB bags.
 * Declared `as const` (one literal, no concatenation) so Supabase can infer the
 * exact row shape from it.
 */
export const STUDENT_LIST_COLUMNS =
  'id, admission_no, first_name, last_name, gender, dob, email, phone, guardian_name, guardian_phone, class_name, section, academic_session_id, status, promoted, date_of_admission, created_at' as const;

export const activateStudentAccountsSchema = z
  .object({
    studentIds: z.array(z.uuid()).min(1, 'Select at least one student'),
    usernameSource: z.enum(['admission_no', 'guardian_phone']),
    password: z.string().min(8, 'Use at least 8 characters'),
  })
  .refine((values) => values.studentIds.length <= 200, {
    message: 'Activate at most 200 accounts at a time',
    path: ['studentIds'],
  });

export type ActivateStudentAccountsInput = z.infer<typeof activateStudentAccountsSchema>;

export const generateLetterSchema = z.object({
  studentId: z.uuid(),
  templateId: z.uuid(),
});

export type GenerateLetterInput = z.infer<typeof generateLetterSchema>;

/** A sibling who is not on this school's roll. */
export const externalSiblingSchema = z.object({
  student_id: z.uuid(),
  name: z.string().trim().min(1, 'Name is required').max(120),
  gender: z.string().trim().max(20).optional().default(''),
  dob: z.string().trim().max(20).optional().default(''),
  institution: z.string().trim().max(120).optional().default(''),
  course: z.string().trim().max(120).optional().default(''),
});

export type ExternalSiblingInput = z.input<typeof externalSiblingSchema>;

/**
 * Which `details` keys the sibling merge may copy.
 *
 * An allow-list, not a filter on what the form happens to send. The merge takes
 * a bag of keys from the browser and writes them into another student's record
 * — without this, a crafted request could set `special_needs`, or a custom
 * field, or anything else that lives in the same jsonb column.
 *
 * Only parent and guardian details are here, because those are the ones two
 * siblings genuinely share. A date of birth is not one of them.
 */
/**
 * The `details` keys that are also columns on `students`, and which column.
 *
 * A father's name is a column — the sibling matcher (0228) compares it, the
 * letters merge it, every report selects it — and the merge only ever wrote
 * `details.father_name`. So "copy the father's name from this sibling"
 * succeeded, reported a copy, and changed nothing anybody could see. The form
 * no longer asks for the detail twin at all (see `SUPERSEDED_DETAILS` in the
 * field registry); the merge writes both so a record saved by either route
 * agrees with itself.
 */
export const MERGEABLE_COLUMNS: Record<string, 'father_name' | 'mother_name'> = {
  father_name: 'father_name',
  mother_name: 'mother_name',
};

export const MERGEABLE_KEYS = new Set<string>([
  ...['father', 'mother'].flatMap((who) => [
    `${who}_salutation`,
    `${who}_name`,
    `${who}_mobile`,
    `${who}_mobile_alt`,
    `${who}_email`,
    `${who}_dob`,
    `${who}_qualification`,
    `${who}_occupation`,
    `${who}_organization`,
    `${who}_designation`,
    `${who}_income`,
    `${who}_addr_line1`,
    `${who}_addr_line2`,
    `${who}_city`,
    `${who}_state`,
    `${who}_country`,
    `${who}_pincode`,
    `${who}_cert_name`,
    `${who}_national_id`,
  ]),
]);

/* -------------------------------------------------------------------------- */
/* Leaving                                                                    */
/* -------------------------------------------------------------------------- */

export const exitRequestSchema = z.object({
  student_id: z.uuid(),
  /** The day they stop attending, which is rarely the day this is entered. */
  leaving_date: z.string().trim().min(4, 'Say when the student leaves'),
  reason: z.string().trim().min(3, 'Give a reason').max(300),
  destination: z.string().trim().max(160).optional().default(''),
});

export type ExitRequestInput = z.input<typeof exitRequestSchema>;

export const exitDecisionSchema = z.object({
  id: z.uuid(),
  decision: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(300).default(''),
});

/**
 * Issuing the certificate.
 *
 * `dues_waived_reason` is optional HERE and required by the database whenever
 * there is anything outstanding. The form cannot know the balance until it asks
 * the server, and a school with nothing owed should not be made to explain
 * itself — so the rule lives where the balance does.
 */
/**
 * Correcting the date a child actually left.
 *
 * ── Why a reason is compulsory ────────────────────────────────────────────
 * The leaving date is not a note. It decides the day the register stops
 * counting the child, it is printed on the certificate, and after issue it is
 * the date `students.inactive_from` carries. Moving it moves all three, and a
 * fortnight later nobody remembers whether it was a correction or a mistake —
 * so the row says, in somebody's words, at the time.
 */
export const exitReviseDateSchema = z.object({
  id: z.uuid(),
  leaving_date: z.string().date(),
  reason: z
    .string()
    .trim()
    .min(10, 'Say why the date is changing — at least 10 characters')
    .max(300),
});

/**
 * Withdrawing a certificate that has already been issued.
 *
 * A compulsory reason for the same purpose the revision has one: the number
 * was minted, the roll was changed, and a family may be holding the paper.
 * None of that should be undone by a click nobody has to account for.
 */
export const exitCancelSchema = z.object({
  id: z.uuid(),
  reason: z
    .string()
    .trim()
    .min(10, 'Say why the certificate is being cancelled — at least 10 characters')
    .max(300),
});

export const exitIssueSchema = z.object({
  id: z.uuid(),
  dues_waived_reason: z.string().trim().max(300).default(''),
  /**
   * What was typed for the lines the design asks and no table holds — conduct
   * above all. Keyed by the template token each one answers, and kept on the
   * exit, so a reprint says what the original said. See 0084.
   */
  certificate_fields: z.record(z.string().max(60), z.string().max(500)).default({}),
});

/** Many children leaving on the same day, for the same reason. */
export const exitBulkSchema = z.object({
  student_ids: z.array(z.uuid()).min(1, 'Nobody is ticked').max(200),
  leaving_date: z.string().trim().min(4, 'Say when they leave'),
  reason: z.string().trim().min(3, 'Give a reason').max(300),
  destination: z.string().trim().max(160).optional().default(''),
});

export type ExitBulkInput = z.input<typeof exitBulkSchema>;

/* -------------------------------------------------------------------------- */
/* The student's file — documents, health, conduct, notes. See 0102.          */
/* -------------------------------------------------------------------------- */

/**
 * One line of the school's STUDENT document checklist. See 0253.
 *
 * The same four fields the admission checklist takes, because it is the same
 * decision asked about a different set of people — so it is literally the same
 * schema, exported under this name because that is what this feature calls it.
 */
export const studentDocumentTypeSchema = documentChecklistSchema;

export type StudentDocumentTypeInput = DocumentChecklistInput;

/**
 * One document against one child.
 *
 * `document_id` is the ADMISSION checklist line when there is one, and empty
 * both when a school attaches something no list anticipated — a court order, a
 * medical exemption — and for a line of the student checklist, which the column
 * cannot point at: it is a foreign key onto `admission_documents`. Those are
 * matched by `name` instead, which is exact because 0253 forbids one name from
 * appearing on both lists. `name` is required either way, because that is what
 * the file is read by.
 */
export const studentDocumentSchema = z.object({
  student_id: z.uuid(),
  document_id: z.union([z.uuid(), z.literal('')]).optional(),
  name: z.string().trim().min(1, 'Name the document').max(120),
  status: z.enum(['pending', 'soft_copy', 'collected']).default('pending'),
  /* A storage PATH since 0394 — these buckets are private and the uploaders
     stopped minting public links. `z.url()` here rejected every path, which
     turned a working upload into a validation failure with nothing on screen
     to explain it. A legacy full URL still parses, so old rows keep working. */
  file_url: z.union([z.string().max(500), z.literal(''), z.null()]).optional(),
  issued_on: optionalDate,
  expires_on: optionalDate,
  note: optionalText(300),
});

export type StudentDocumentInput = z.input<typeof studentDocumentSchema>;

/** A measurement is a number or it is nothing — never the string "". */
const optionalNumber = (min: number, max: number, message: string) =>
  z
    .union([z.coerce.number().min(min, message).max(max, message), z.literal(''), z.null()])
    .optional();

export const healthCheckupSchema = z.object({
  student_id: z.uuid(),
  checked_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Say when the checkup happened'),
  height_cm: optionalNumber(1, 299, 'Enter a height in centimetres'),
  weight_kg: optionalNumber(1, 499, 'Enter a weight in kilograms'),
  vision_left: optionalText(40),
  vision_right: optionalText(40),
  dental: optionalText(120),
  ear_nose_throat: optionalText(120),
  bp: optionalText(20),
  pulse: optionalNumber(1, 299, 'Enter a pulse'),
  remarks: optionalText(500),
  examined_by: optionalText(120),
  hearing_left: optionalText(40),
  hearing_right: optionalText(40),
  uses_glasses: z.boolean().default(false),
  uses_hearing_aid: z.boolean().default(false),
});

export type HealthCheckupInput = z.input<typeof healthCheckupSchema>;

export const incidentSchema = z
  .object({
    student_id: z.uuid(),
    occurred_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Say when it happened'),
    category: z
      .enum([
        'discipline',
        'bullying',
        'property',
        'attendance',
        'uniform',
        'academic',
        'safety',
        'commendation',
        'injury',
        'illness',
        'other',
      ])
      .default('other'),
    severity: z.enum(['minor', 'major', 'serious']).default('minor'),
    description: z.string().trim().min(3, 'Say what happened').max(2000),
    action_taken: optionalText(1000),
    reported_by: optionalText(120),
    parents_informed: z.boolean().default(false),
    informed_on: optionalDate,
    status: z.enum(['open', 'resolved']).default('open'),
    resolved_on: optionalDate,
    resolution: optionalText(1000),
  })
  /**
   * Mirrors `student_incidents_informed_ck`. The database is the enforcing
   * copy; this one exists so the form can say which field is wrong instead of
   * surfacing a constraint name. If you change one, change both.
   */
  .refine((value) => !value.informed_on || value.parents_informed, {
    message: 'Tick "parents informed" before dating it',
    path: ['informed_on'],
  })
  .refine((value) => value.status === 'resolved' || (!value.resolved_on && !value.resolution), {
    message: 'Only a resolved incident carries a resolution',
    path: ['resolution'],
  });

export type IncidentInput = z.input<typeof incidentSchema>;

export const studentNoteSchema = z.object({
  student_id: z.uuid(),
  noted_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Say when'),
  category: z
    .enum(['general', 'academic', 'behaviour', 'attendance', 'fees', 'health', 'meeting', 'phone_call'])
    .default('general'),
  body: z.string().trim().min(1, 'Write the note').max(2000),
});

export type StudentNoteInput = z.input<typeof studentNoteSchema>;

/**
 * Setting a child's photograph.
 *
 * The upload happens in the browser and this is the storage PATH it wrote to —
 * not a URL. `student-docs` went private in 0394, so there is no public link to
 * store and a signed one must not be stored: it expires, and a column read next
 * month would hand back a dead address. `z.url()` stood here until then, which
 * meant the upload reached the bucket and the save was refused with nothing on
 * screen to say why.
 */
export const studentPhotoSchema = z.object({
  student_id: z.uuid(),
  photo_url: z.union([z.string().min(1).max(500), z.null()]),
});
