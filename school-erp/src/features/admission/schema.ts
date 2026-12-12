import { z } from 'zod';

import { ADMISSION_STAGES, ENQUIRY_SOURCES, PAYMENT_MODES } from '@/features/admission/constants';
import {
  documentChecklistSchema,
  type DocumentChecklistInput,
} from '@/lib/documents/checklist-schema';
import { optionalEmailField, optionalPhoneField } from '@/lib/validation/primitives';

const optionalText = (max = 200) =>
  z.union([z.string().trim().max(max), z.literal('')]).optional().nullable();

const optionalDate = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date'), z.literal('')])
  .optional()
  .nullable();

/**
 * `[0-9+\-\s()]{6,20}` accepted `000000`, `+++++++` and a landline typed as a
 * mobile. An Indian mobile begins 6, 7, 8 or 9 and has ten digits — and the
 * consequence of accepting anything else is that nobody rings the parent about
 * their child's admission, which is discovered weeks later by the parent.
 */
const optionalPhone = optionalPhoneField;
const optionalEmail = optionalEmailField;

// The value schema is itself `.optional()`: a DetailField nobody has filled
// in yet is `undefined` in react-hook-form's value tree the moment it's
// registered, and a union without `undefined` in it rejects that outright —
// see the identical fix and full explanation in `features/students/schema.ts`.
const jsonBag = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]).optional())
  .default({});

/**
 * An admission enquiry. Sequence numbers (enquiry_no / application_no) are
 * assigned by database triggers, so the form never sends them.
 */
export const enquirySchema = z.object({
  academic_session_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  student_name: z.string().trim().min(2, "Enter the student's name").max(120),
  parent_name: optionalText(120),
  phone: optionalPhone,
  email: optionalEmail,
  class_applied: optionalText(60),
  /*
   * Optional on the ENQUIRY, required at ADMISSION.
   *
   * 0534 made the section mandatory for every child on a roll, and this schema
   * briefly followed it — which refused every Quick add and every enquiry taken
   * on a form that hides the box. The enquiry form ships with Section hidden
   * (`FORM_DEFAULTS`: "the office allots a section at admission"), the full form
   * offers "Any" as an answer, and the registry and 0534 both leave the admission
   * forms out of the always-required list on purpose: an enquiry is a
   * conversation, not a place on a register.
   *
   * The section is enforced where the child actually joins a roll: the confirm
   * dialog blocks its button without one, and `confirm_admission` refuses a
   * sectionless admission whichever route the call arrives by.
   */
  section: optionalText(20),
  source: z.enum(ENQUIRY_SOURCES).default('walk-in'),
  status: z.enum(ADMISSION_STAGES).default('enquiry'),
  dob: optionalDate,
  gender: optionalText(20),
  address: optionalText(300),
  previous_school: optionalText(150),
  follow_up_date: optionalDate,
  notes: optionalText(1000),
  /*
   * ── What this child will be billed, mapped on the form itself (0499) ──────
   *
   * Deliberately WITHOUT a `.default()`, unlike every other optional field
   * here, and the difference matters. The form draws this section only from
   * the evaluation step onward, so a save from an earlier stage — or from
   * Quick add, or from the family workspace — carries none of these keys. A
   * default would turn that absence into `[]` and `null` and wipe a mapping
   * somebody had already made, which is precisely the bug the `details` merge
   * in `updateEnquiry` exists to prevent. Absent means UNCHANGED; the action
   * writes each of these only when the payload actually carries it.
   */
  fee_category_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  optional_fee_type_ids: z.array(z.uuid()).max(50).optional(),
  transport_stop_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  transport_direction: z.union([z.enum(['pickup', 'drop', 'both']), z.null()]).optional(),
  details: jsonBag,
  custom_fields: jsonBag,
});

/**
 * Cross-field rules.
 *
 * These are hard validations rather than configurable rules because they are
 * true for every school: a date of birth in the future is a typo anywhere, and
 * an enquiry with no way to contact anybody cannot be followed up by anyone.
 * Age bands, by contrast, differ per school and per class and live in
 * `validation.ts` as policy — see the file header there.
 */
export const enquiryFormSchema = enquirySchema.superRefine((value, ctx) => {
  if (value.dob) {
    const today = new Date().toISOString().slice(0, 10);
    if (value.dob > today) {
      ctx.addIssue({
        code: 'custom',
        path: ['dob'],
        message: 'A date of birth cannot be in the future.',
      });
    }
  }

  const hasPhone = Boolean(value.phone && value.phone !== '');
  const hasEmail = Boolean(value.email && value.email !== '');
  if (!hasPhone && !hasEmail) {
    ctx.addIssue({
      code: 'custom',
      path: ['phone'],
      message: 'Enter a phone number or an email address. An enquiry with neither cannot be followed up.',
    });
  }

  if (value.follow_up_date && value.dob && value.follow_up_date < value.dob) {
    ctx.addIssue({
      code: 'custom',
      path: ['follow_up_date'],
      message: 'The follow-up date cannot be before the date of birth.',
    });
  }
});

export type EnquiryInput = z.input<typeof enquirySchema>;
export type EnquiryValues = z.output<typeof enquirySchema>;

/**
 * Moving a record forward, and — arriving at Confirmation — saying where it
 * stands.
 *
 * The outcome used to be assumed: every record entering the confirmation stage
 * was written `shortlist` whatever the evaluation had just said, so a candidate
 * who had plainly failed and one the school wanted sat in the list reading the
 * same word, and somebody had to go back and change it on a second screen. The
 * decision is taken at the moment of the move, so it is asked for at the moment
 * of the move.
 *
 * Optional, and only meaningful on the way into `confirmation`. A record moving
 * enquiry → application has no outcome to record, and the action ignores one
 * sent anyway rather than inventing a state the rest of the pipeline cannot read.
 */
export const advanceStageSchema = z.object({
  enquiryId: z.uuid(),
  status: z.enum(ADMISSION_STAGES),
  outcome: z.enum(['shortlist', 'waitlist', 'rejected']).optional(),
});

export const setOutcomeSchema = z.object({
  enquiryId: z.uuid(),
  outcome: z.enum(['shortlist', 'waitlist', 'rejected']),
});

export const confirmAdmissionSchema = z.object({
  enquiryId: z.uuid(),
  /*
   * Empty means "let the register decide" (0505).
   *
   * It used to be `min(1)`, which was right while `confirm_admission` wrote
   * whatever it was handed — and wrong the moment the dialog started offering
   * a number, because what it offered was a PREVIEW off a counter nothing ever
   * moved. Every confirmation was handed the same number and the second one
   * collided. An empty string now reaches the RPC and the number is taken by
   * the database inside the insert, which is where every other number in this
   * product is taken. `numbering` below says which of the two was meant.
   */
  admissionNo: optionalText(40),
  /*
   * How the number was arrived at, so the refusal below can tell the two
   * empties apart: a clerk who chose "Enter manually" and left the box blank
   * has made a mistake, and one who chose Automatic has made a decision.
   */
  numbering: z.enum(['auto', 'manual']).optional(),
  section: optionalText(20),
  sessionId: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  dateOfAdmission: optionalDate,
  /*
   * The price list the child joins. Optional in the shape and required by the
   * RPC wherever the school has categories at all — the dialog asks for it and
   * disables its own button, and `confirm_admission` refuses regardless, which
   * is the copy that matters when the call arrives from anywhere else.
   */
  feeCategoryId: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  /*
   * The class this child is actually joining (0504).
   *
   * Sent on every confirmation, because the dialog now shows it — and the
   * empty string is what a record with no class at all has always carried, so
   * it maps to the null the RPC reads as "keep the record's own". A name that
   * matches nothing is refused there rather than here: the list of classes is
   * the school's, and this schema is not holding it.
   */
  classApplied: optionalText(60),
}).superRefine((values, ctx) => {
  if (values.numbering !== 'auto' && !(values.admissionNo ?? '').trim()) {
    ctx.addIssue({
      code: 'custom',
      path: ['admissionNo'],
      message: 'An admission number is required',
    });
  }
});

export type ConfirmAdmissionInput = z.input<typeof confirmAdmissionSchema>;

export const followupSchema = z.object({
  enquiry_id: z.uuid(),
  stage: optionalText(30),
  followed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date'),
  next_followup_date: optionalDate,
  remark: z.string().trim().min(1, 'Add a short note').max(500),
});

export type FollowupInput = z.input<typeof followupSchema>;

export const enquiryDocumentSchema = z.object({
  enquiry_id: z.uuid(),
  document_id: z.union([z.uuid(), z.null()]).optional(),
  name: z.string().trim().min(1).max(120),
  status: z.enum(['pending', 'soft_copy', 'collected']),
  /* A storage PATH since 0394 — these buckets are private and the uploaders
     stopped minting public links. `z.url()` here rejected every path, which
     turned a working upload into a validation failure with nothing on screen
     to explain it. A legacy full URL still parses, so old rows keep working. */
  file_url: z.union([z.string().max(500), z.literal(''), z.null()]).optional(),
});

export type EnquiryDocumentInput = z.input<typeof enquiryDocumentSchema>;

export const evaluationSchema = z.object({
  enquiryId: z.uuid(),
  /**
   * Marks obtained, keyed by SUBJECT ID.
   *
   * Keyed by name until migration 0033, which is exactly the defect that broke:
   * renaming a paper orphaned every mark already recorded against it, silently,
   * and there was no way to notice. Ids do not change.
   */
  marks: z.record(z.string(), z.union([z.coerce.number().min(0), z.null()])),
  /**
   * Subject ids the candidate was absent for. Separate from a null mark, which
   * means "not entered yet" — absent and un-entered look identical in a single
   * nullable number, and they are not the same thing to whoever decides.
   */
  absent: z.array(z.string()).default([]),
  remark: optionalText(500),
});

export type EvaluationInput = z.input<typeof evaluationSchema>;

export const collectFeeSchema = z.object({
  enquiry_id: z.uuid(),
  /**
   * WHICH named fee is being taken (0233), not just how much.
   *
   * Required rather than optional. Without it a receipt cannot say whether the
   * ₹500 was the form fee or the prospectus, "what is still outstanding" is a
   * question nobody can answer per fee, and — since 0245 — the print path has
   * no way to choose between a school's prospectus design and its form design.
   * A single anonymous amount is what this module had, and it is what the whole
   * named-fee model exists to replace.
   */
  application_fee_id: z.uuid('Choose which fee is being collected'),
  amount: z.coerce.number().min(0.01, 'Enter an amount greater than zero').max(10_000_000),
  payment_mode: z.enum(PAYMENT_MODES).default('cash'),
  reference_no: optionalText(60),
  remark: optionalText(300),
});

export type CollectFeeInput = z.input<typeof collectFeeSchema>;

/* -------------------------------------------------------------------------- */
/* Admission configuration                                                     */
/* -------------------------------------------------------------------------- */

/*
 * `admissionSettingsSchema` lived here until 0089. Enquiry, application,
 * admission and receipt numbering moved onto `number_series`, which is edited
 * by `@/features/numbering` — see `saveNumberSeries`. The columns it wrote are
 * still on `admission_settings`, carried across by the migration and read by
 * nothing, because dropping a counter a school's numbers were derived from is
 * not a thing to do in the same release that stops using it.
 */

/**
 * The admission checklist's line — the shared checklist shape under the name
 * this module has always exported. 0253 gave student documents a master of
 * their own with the same four fields; `documentChecklistSchema` is that shape,
 * defined once so the two lists cannot drift into two versions of it.
 */
export const admissionDocumentSchema = documentChecklistSchema;

export type AdmissionDocumentInput = DocumentChecklistInput;

export const examSubjectSchema = z
  .object({
    class_name: z.string().trim().min(1, 'Pick a class').max(60),
    subject_name: z.string().trim().min(1, 'Subject name is required').max(80),
    duration: optionalText(40),
    max_marks: z.coerce.number().min(1, 'Max marks must be greater than zero').max(1000),
    pass_marks: z.coerce.number().min(0).max(1000),
    sort_order: z.coerce.number().int().min(0).default(0),
  })
  .refine((values) => values.pass_marks <= values.max_marks, {
    message: 'Pass marks cannot exceed max marks',
    path: ['pass_marks'],
  });

export type ExamSubjectInput = z.input<typeof examSubjectSchema>;

/**
 * One paper, added to several classes at once.
 *
 * The single-class schema above is what the edit dialog posts, and it stays:
 * editing a paper edits ONE row, in one class, and a list there would be an
 * edit that silently rewrites papers the user is not looking at.
 *
 * Creating is the opposite case. "Mathematics, 100, pass 35" is the same paper
 * for Classes I to V, and typing it five times is five chances to type 30 once.
 * So the create dialog posts the classes it should land in, and the action
 * writes one row per class — separate rows, because from that moment each class
 * may diverge, and a shared row would make correcting Class V's total rewrite
 * the other four.
 */
export const examPaperSchema = examSubjectSchema.safeExtend({
  class_names: z
    .array(z.string().trim().min(1).max(60))
    .min(1, 'Pick at least one class')
    .max(60, 'That is more classes than any school has'),
});

export type ExamPaperInput = z.input<typeof examPaperSchema>;

/**
 * What passing means for one class (0232).
 *
 * `pass_percent` is nullable and that is load-bearing: null means the school
 * has set no aggregate bar, which is not the same as a bar of zero. An empty
 * box therefore has to survive as null rather than being coerced to a number
 * that would pass a candidate who scored nothing.
 */
export const examRuleSchema = z.object({
  class_name: z.string().trim().min(1, 'Pick a class').max(60),
  pass_percent: z
    .union([z.literal(''), z.coerce.number().min(1).max(100)])
    .transform((value) => (value === '' ? null : value))
    .nullable(),
  require_each_subject: z.boolean(),
});

export type ExamRuleInput = z.input<typeof examRuleSchema>;

/**
 * Copy one class's papers onto others.
 *
 * The targets are named rather than "all the rest": a school that has set up
 * Class I and Class IX differently must not have one silently overwrite the
 * other because somebody clicked a button that said "apply everywhere".
 */
export const copyExamSetupSchema = z.object({
  from_class: z.string().trim().min(1).max(60),
  to_classes: z.array(z.string().trim().min(1).max(60)).min(1, 'Pick at least one class'),
  /** Whether to clear the target's existing papers first. */
  replace: z.boolean().default(false),
});

export type CopyExamSetupInput = z.input<typeof copyExamSetupSchema>;

/**
 * An application fee, as the form fills it in.
 *
 * `class_ids` empty means EVERY class in the session — the same convention the
 * class list carries in the database (0233). It is not a default standing in
 * for "unset": one price for the whole school is what most schools charge, and
 * writing thirteen rows to say so would make "did they choose all of them, or
 * has a class been added since?" unanswerable.
 *
 * `collect_at_stage` null means no stage owns the fee, so nothing is ever
 * flagged as overdue for it — the office takes it whenever it is offered.
 */
export const applicationFeeSchema = z.object({
  academic_session_id: z.uuid(),
  name: z.string().trim().min(2, 'Give the fee a name').max(80),
  amount: z.coerce.number().min(0).max(10_000_000),
  collect_at_stage: z
    .union([z.enum(ADMISSION_STAGES), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null),
  /**
   * How it may be paid (0249).
   *
   * Required, and deliberately NOT `.default('offline')`. This file's own header
   * says why: `zodResolver` needs `z.input` and `z.output` to be the same type,
   * and a `.default()` anywhere in a form schema makes the field optional on the
   * way in and required on the way out — which is a form whose values do not
   * typecheck against itself. The dialog supplies `offline` for a new fee, which
   * is where a default belongs.
   *
   * The database refuses `online` and `both` without a live gateway. This
   * schema does not repeat that check — it cannot see the gateways — so the
   * screen asks first and the trigger is what actually holds.
   */
  payment_mode: z.enum(['offline', 'online', 'both']),
  /**
   * Which account this fee's money belongs to (0312).
   *
   * Null is "the school default", and is what every fee was before the column
   * existed — so this is an option added, not a decision forced. A union with
   * `z.null()` rather than `.optional()` for the reason the header gives about
   * `.default()`: the dialog always sends a value, and a field that is
   * sometimes absent makes `z.input` and `z.output` disagree.
   */
  bank_account_id: z.union([z.uuid(), z.null()]),
  class_ids: z.array(z.uuid()).default([]),
});

export type ApplicationFeeInput = z.input<typeof applicationFeeSchema>;

/**
 * The public form's switch and its words.
 *
 * Its own schema and its own upsert of its own columns. It shares a row with
 * the counters 0005 put there, and a single schema covering both would have
 * meant saving the intro text silently rewrote a number prefix, and the
 * reverse — which is still true of anything else that touches that row.
 *
 * `portal_enabled` has no default. A default of `false` in a partial upsert
 * would switch a live form off every time somebody saved the intro text.
 */
export const portalSettingsSchema = z.object({
  portal_enabled: z.boolean(),
  portal_intro: optionalText(1200),
  portal_thank_you: optionalText(1200),
  /**
   * The window the form is published in. Both optional and both inclusive: a
   * form that opens on the 1st is open ON the 1st, which is what a parent
   * reading the date assumes. Ordering is checked below rather than here,
   * because the message belongs on the field the school can fix.
   */
  portal_opens_on: optionalDate,
  portal_closes_on: optionalDate,
  /**
   * Whether an enquiry is checked by the office before the family may go on to
   * the application section of the public form.
   *
   * It used to gate a passcode: submitting either minted one there and then, or
   * waited for somebody to press Approve. There are no passcodes now, and this
   * gates the thing it was always really about — how far a family may carry
   * their own record before the school has looked at it.
   *
   * No default, for the same reason `portal_enabled` has none: a partial save
   * would silently open a gate the school had closed.
   */
  portal_requires_approval: z.boolean(),
  /**
   * Whether a family may have a copy of their own admission form, and in what
   * form (0251).
   *
   * `hidden` is the default and the answer for every school that has never
   * opened the control: a school's designed form may carry a seal or a serial,
   * and putting a PDF of it in circulation before the seat is decided is a
   * decision that belongs to the school rather than to this product.
   */
  portal_pdf: z.enum(['hidden', 'preview', 'download']),
})
  .refine(
    (v) => !v.portal_opens_on || !v.portal_closes_on || v.portal_opens_on <= v.portal_closes_on,
    {
      message: 'The form cannot close before it opens',
      path: ['portal_closes_on'],
    },
  );

export type PortalSettingsInput = z.input<typeof portalSettingsSchema>;

/**
 * Which stages a school runs.
 *
 * The form posts the SKIPPED list rather than the enabled one, matching the
 * column, so a stage added to the pipeline later is on by default for every
 * existing school instead of silently off for all of them.
 *
 * `enquiry` and `confirmation` are absent from the enum, not merely rejected by
 * it: every record is created at the first and the student record is made at
 * the last, so a pipeline configured without either has no beginning or no end.
 * The database holds the same rule in a CHECK — this copy exists so the screen
 * can leave the switch out rather than offer one that fails on save.
 */
export const skippedStagesSchema = z.object({
  skipped_stages: z
    .array(z.enum(['application', 'evaluation']))
    .max(2)
    .default([]),
});

export type SkippedStagesInput = z.input<typeof skippedStagesSchema>;

/**
 * Where a new record may be created.
 *
 * The form posts the ENABLED list rather than the skipped one — the opposite of
 * `skippedStagesSchema`, and deliberately. A stage added to the pipeline later
 * must not become a place records can suddenly appear at without anybody
 * choosing it, whereas a stage added to the pipeline should still be a stage
 * records can be moved through. Each list is written the way that makes the
 * safe answer the default one.
 *
 * `enquiry` is required rather than merely allowed: it is where every record
 * began before 0082, and a list without it is a pipeline nothing can enter.
 * The database holds the same rule in a CHECK.
 *
 * The list is validated the same way whether or not direct entry is switched
 * on: switching it off does not clear the school's choice, it stops it being
 * consulted, so a list saved while the switch is off still has to be a list
 * that would work when it is switched back on.
 */
export const entryStagesSchema = z.object({
  /**
   * Whether the list below is consulted at all (0227). Defaulted rather than
   * required: a caller that predates the switch means "leave it as the school
   * set it", and the action reads the stored value in that case rather than
   * silently switching direct entry on.
   */
  direct_entry_enabled: z.boolean().optional(),
  entry_stages: z
    .array(z.enum(ADMISSION_STAGES))
    .min(1, 'A record has to be able to start somewhere')
    .max(ADMISSION_STAGES.length)
    .refine((stages) => stages.includes('enquiry'), {
      message: 'Every school can start a record at the enquiry stage, and that stage cannot be switched off.',
    }),
});

export type EntryStagesInput = z.input<typeof entryStagesSchema>;

/**
 * The conditions a record must meet before it moves on.
 *
 * Four, not the nine the reference product lists. The other five compare
 * against something no table holds — a pass mark, an assigned elective, a fee
 * category on a student record that does not exist until confirmation creates
 * it. A rule that cannot say what it is comparing against refuses records for
 * reasons nobody can explain, so those wait for the data rather than shipping
 * as switches that do nothing.
 *
 * All default false. These are policy, not correctness: a school running fine
 * without them keeps running fine.
 */
export const admissionValidationsSchema = z.object({
  require_fee: z.boolean().default(false),
  require_documents: z.boolean().default(false),
  require_marks: z.boolean().default(false),
  require_custom_fields: z.boolean().default(false),
});

export type AdmissionValidationsInput = z.input<typeof admissionValidationsSchema>;

/**
 * The online-admission switches.
 *
 * Split from `portalSettingsSchema` because those five fields decide whether a
 * form exists at all and these decide how it behaves once it does — and because
 * this bag is stored as JSON, so adding the next switch needs no migration.
 *
 * Each key is either acting or it is not, and the screen says which. A stored
 * switch that nothing reads is not a feature, it is a promise the school thinks
 * has been kept.
 */
export const admissionOptionsSchema = z.object({
  /* -- acting ---------------------------------------------------------- */
  terms_enabled: z.boolean().default(false),
  terms_text: z.string().trim().max(500).optional().default(''),
  hide_confirmation: z.boolean().default(false),
  allow_multiple: z.boolean().default(true),
  dedupe_name_session: z.boolean().default(true),
  dedupe_dob: z.boolean().default(false),
  dedupe_phone: z.boolean().default(false),
  show_fee_column: z.boolean().default(false),
  enable_siblings: z.boolean().default(false),
  enable_staff_children: z.boolean().default(false),

  /* -- stored, not yet acting ------------------------------------------ */
  allow_online_payment: z.boolean().default(false),
  otp_validation: z.boolean().default(false),
  online_exam: z.boolean().default(false),
  age_criteria: z.boolean().default(false),
});

export type AdmissionOptionsInput = z.input<typeof admissionOptionsSchema>;

/**
 * The age a class admits, per class.
 *
 * `dob_from`/`dob_to` are INCLUSIVE — see 0081. The labels say "on or after"
 * and "on or before" rather than the reference product's "after"/"before",
 * because the boundary day is the case that becomes an argument at a counter,
 * and an ambiguous label leaves a family to find out which way it went.
 *
 * Both pairs travel together whichever mode is in use, so switching modes to
 * look at the other does not throw away the one you are not using.
 */
export const ageCriteriaRowSchema = z
  .object({
    class_id: z.uuid(),
    dob_from: optionalDate,
    dob_to: optionalDate,
    min_age: z.union([z.coerce.number().min(0).max(30), z.null()]).optional(),
    max_age: z.union([z.coerce.number().min(0).max(30), z.null()]).optional(),
  })
  .refine((r) => !r.dob_from || !r.dob_to || r.dob_from <= r.dob_to, {
    message: 'The later date cannot come before the earlier one',
    path: ['dob_to'],
  })
  .refine((r) => r.min_age == null || r.max_age == null || r.min_age <= r.max_age, {
    message: 'The maximum age cannot be below the minimum',
    path: ['max_age'],
  });

export const ageCriteriaSchema = z
  .object({
    age_mode: z.enum(['dob', 'age']).default('dob'),
    age_reference: z.enum(['today', 'date']).default('today'),
    age_reference_date: optionalDate,
    rows: z.array(ageCriteriaRowSchema).max(200).default([]),
  })
  .refine((v) => v.age_reference !== 'date' || Boolean(v.age_reference_date), {
    message: 'Give the date ages are measured at',
    path: ['age_reference_date'],
  });

export type AgeCriteriaInput = z.input<typeof ageCriteriaSchema>;
