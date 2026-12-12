import { z } from 'zod';

/**
 * What the public form accepts.
 *
 * Every rule here is also enforced by `portal_submit_enquiry`, which is the one
 * that counts — this is a stranger's browser and nothing it sends is trusted.
 * The duplication is deliberate: the database refuses in a sentence written for
 * an error log, and a parent filling in a form on a phone deserves to be told
 * which field is wrong before they submit it.
 *
 * No `.transform()` and no `.default()`: `zodResolver` requires `z.input` and
 * `z.output` to be the same type, and a schema that narrows on parse produces a
 * form whose values do not typecheck against itself.
 */

const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Please keep this under ${max} characters.`)
    .optional();

/**
 * A bag of answers to questions this file cannot name — a school's own custom
 * fields, or the application form's `details` keys. Which keys exist is a row
 * read at request time, so the shape cannot be a module constant shared by
 * every tenant.
 *
 * The VALUE may be `undefined`, and that is not slack. React Hook Form
 * materialises a key for every input it has rendered and leaves it undefined
 * until somebody types in it, so a section the parent has merely looked at
 * arrives as `{ aadhaar: undefined, category: undefined }`. A union of the
 * three primitives rejects that, and the rejection lands as
 *
 *     Invalid input: expected string, received undefined
 *
 * printed under four boxes nobody has touched — a form refusing to go on
 * because of the questions it has just drawn, in a sentence written for a type
 * checker. Unanswered is unanswered. Whether it was ALLOWED to be unanswered is
 * `checkCustomFields`' and `checkRequiredFields`' business, and they say so in
 * words the parent can act on.
 *
 * `undefined` never reaches the database either way: `JSON.stringify` drops it,
 * and the write paths take only `string`, `number` and `boolean`.
 */
const answerBag = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean()]).optional())
  .optional();

export const portalApplicationSchema = z.object({
  student_name: z
    .string()
    .trim()
    .min(2, 'Please enter the student’s full name.')
    .max(120, 'That name is too long.'),
  parent_name: optional(120),
  // Indian mobile numbers begin 6, 7, 8 or 9. A ten-digit number starting with
  // anything else is a landline or a typo, and either way the school cannot
  // send an SMS to it.
  phone: z
    .string()
    .trim()
    .regex(/^[6-9][0-9]{9}$/, 'Enter a ten-digit mobile number starting 6, 7, 8 or 9.'),
  email: z.union([z.literal(''), z.email('Enter a valid email address.')]).optional(),
  class_applied: z.string().trim().min(1, 'Choose the class you are applying for.'),
  dob: optional(10),
  gender: optional(20),
  address: optional(400),
  previous_school: optional(160),
  notes: optional(600),
  /**
   * A school's own questions — see `answerBag`. `portal_submit_enquiry` filters
   * this against the placements the school actually has on the public form and
   * drops anything else, so an extra key in this object reaches nothing.
   */
  custom_fields: answerBag,
});

export type PortalApplicationInput = z.infer<typeof portalApplicationSchema>;

/**
 * Checking on an application: the mobile number, and nothing else.
 *
 * The reference number used to be required alongside it, and that was the
 * stronger key — see 0247 for the trade and what bounds it. It went because of
 * who this form is for: a parent who filled it in on a borrowed phone three
 * weeks ago has the number the school would ring and does not have the
 * reference, and asking for both put the phone call back that the portal was
 * built to remove.
 *
 * One box, ten digits, the same number they typed when they applied.
 */
export const portalStatusSchema = z.object({
  phone: z
    .string()
    .trim()
    .regex(/^[6-9][0-9]{9}$/, 'Enter the ten-digit mobile number you gave the school.'),
});

export type PortalStatusInput = z.infer<typeof portalStatusSchema>;

/**
 * Finishing an application that was already submitted.
 *
 * Everything is optional, which is the point: a parent comes back to add the
 * address and should not be made to retype the class. `portal_update_enquiry`
 * leaves any key it is not sent alone, so a partially filled step saves what it
 * has rather than blanking what it does not.
 *
 * The four fields the parent cannot change — name, class, phone, session — are
 * absent from this schema entirely rather than present and ignored. A field on
 * a form is a promise that it does something.
 */
export const portalContinueSchema = z.object({
  reference: z.string().trim().min(3).max(40),
  phone: z
    .string()
    .trim()
    .regex(/^[6-9][0-9]{9}$/, 'Enter the mobile number you applied with.'),
  parent_name: optional(120),
  email: z.union([z.literal(''), z.email('Enter a valid email address.')]).optional(),
  dob: optional(10),
  gender: optional(20),
  address: optional(400),
  previous_school: optional(160),
  notes: optional(600),
  /** A preferred section. The office allots the real one. */
  section: optional(40),
  /**
   * The application form's detail fields (0250) — see `answerBag`.
   * `portal_update_enquiry` filters this against the fields the school actually
   * shows on its application form and merges the rest onto what is stored, so
   * an extra key reaches nothing and a missing one blanks nothing.
   */
  details: answerBag,
  custom_fields: answerBag,
});

export type PortalContinueInput = z.infer<typeof portalContinueSchema>;
