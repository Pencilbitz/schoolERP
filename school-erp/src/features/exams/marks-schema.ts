import { z } from 'zod';

/**
 * Mark entry — what the grid and the importer accept.
 *
 * EX-2 of docs/architecture/17-examination-module.md. The database holds the
 * invariants (a mark cannot exceed its activity, an absent child has no mark,
 * an approved batch refuses every write); these are the shapes, so a screen can
 * mark a cell rather than failing a save with a constraint name.
 */

export const EXAM_PRESENCES = [
  'present',
  'absent',
  'exempt',
  'medical',
  'malpractice',
  'not_applicable',
] as const;

export const EXAM_PRESENCE_LABELS: Record<(typeof EXAM_PRESENCES)[number], string> = {
  present: 'Present',
  absent: 'Absent',
  exempt: 'Exempt',
  medical: 'Medical',
  malpractice: 'Malpractice',
  not_applicable: 'Not applicable',
};

/** What the grid shows in a cell instead of a number, and what may be typed. */
export const EXAM_PRESENCE_CODES: Record<(typeof EXAM_PRESENCES)[number], string> = {
  present: '',
  absent: 'AB',
  exempt: 'EX',
  medical: 'MC',
  malpractice: 'MP',
  not_applicable: 'NA',
};

/**
 * Whether the component still counts in the total.
 *
 * A deliberate mirror of `exam_presence_scores_zero()` (0197), not a reading of
 * it: the entry grid computes a live subject total, and the only way a teacher
 * would ever see the engine disagree with the screen is if the two rules were
 * written down separately. `absent` and `malpractice` score nothing and stay
 * in; everything else comes out of the denominator on both sides.
 */
export const presenceScoresZero = (presence: (typeof EXAM_PRESENCES)[number]) =>
  presence === 'absent' || presence === 'malpractice';

/** The code a person may type into a cell, resolved to its status. */
export const presenceFromCode = (
  text: string,
): (typeof EXAM_PRESENCES)[number] | null => {
  const upper = text.trim().toUpperCase();
  if (upper === '') return null;
  const match = (Object.keys(EXAM_PRESENCE_CODES) as (typeof EXAM_PRESENCES)[number][]).find(
    (key) => EXAM_PRESENCE_CODES[key] !== '' && EXAM_PRESENCE_CODES[key] === upper,
  );
  return match ?? null;
};

/**
 * ── The trap this shape exists to avoid ────────────────────────────────────
 * `z.coerce.number()` runs `Number(value)`, and `Number(null)` is **0**. So
 * `z.union([z.coerce.number(), z.null()])` — the obvious spelling — quietly
 * turns every empty box into a nought, which fails every child whose component
 * the teacher has not reached yet. The null is matched FIRST so coercion never
 * sees it, and the preprocess folds a form's empty string into the same null.
 *
 * 0071's `markSchema` learned this the hard way; the same reasoning applies one
 * level down.
 */
const optionalMark = z.preprocess(
  (value) => (value === '' || value === undefined ? null : value),
  z.union([z.null(), z.coerce.number<number>().min(0).max(1000)]),
);

export const activityMarkCellSchema = z.object({
  activity_id: z.uuid(),
  marks: optionalMark,
  /**
   * 0192. Null on a numeric component; on a graded one, an unchosen grade is
   * the blank that means "not keyed yet" — the same distinction the empty box
   * draws for a mark. Which grades are acceptable is decided by the component's
   * scale, in `writeActivityMarks`, because only the server knows it.
   */
  grade: z
    .union([z.string().trim().max(40), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
  presence: z.enum(EXAM_PRESENCES).default('present'),
});

export const activityMarkRowSchema = z.object({
  student_id: z.uuid(),
  cells: z.array(activityMarkCellSchema).max(40),
});

export const saveActivityMarksSchema = z.object({
  subject_map_id: z.uuid(),
  /** Null means the whole class, for a subject not split by section. */
  section_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  rows: z.array(activityMarkRowSchema).max(250),
});

export type SaveActivityMarksInput = z.input<typeof saveActivityMarksSchema>;

/* -------------------------------------------------------------------------- */
/* The approval workflow — §4.3                                               */
/* -------------------------------------------------------------------------- */

export const EXAM_BATCH_STATUSES = [
  'draft',
  'submitted',
  'sent_back',
  'approved',
  'locked',
] as const;

export const EXAM_BATCH_STATUS_LABELS: Record<(typeof EXAM_BATCH_STATUSES)[number], string> = {
  draft: 'Draft',
  submitted: 'Awaiting approval',
  sent_back: 'Sent back',
  approved: 'Approved',
  locked: 'Locked',
};

export const EXAM_BATCH_STATUS_HINTS: Record<(typeof EXAM_BATCH_STATUSES)[number], string> = {
  draft: 'Being keyed in. Marks can still be changed.',
  submitted: 'With the class teacher or exam coordinator for checking.',
  sent_back: 'Returned for correction. Marks can be changed again.',
  approved: 'Checked and signed off. Marks are frozen until somebody unlocks them.',
  locked: 'Sealed. Marks are frozen until somebody unlocks them.',
};

const batchTarget = {
  subject_map_id: z.uuid(),
  section_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
};

export const submitMarksSchema = z.object(batchTarget);

export const reviewMarksSchema = z.object({
  ...batchTarget,
  approve: z.boolean(),
  note: z
    .union([z.string().trim().max(300), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null),
});

/**
 * Several batches signed off in one act, from the approval queue.
 *
 * Capped at fifty because that is a screenful of a school's worst morning, and
 * because each one is a separate read-then-write — an unbounded list would be a
 * button that takes a minute and cannot be told how far it got.
 */
export const reviewMarksBulkSchema = z.object({
  targets: z.array(z.object(batchTarget)).min(1).max(50),
  approve: z.boolean(),
  note: z
    .union([z.string().trim().max(300), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null),
});

/**
 * §4.3: unlocking is "an explicit Unlock action by an authorised role, which is
 * logged". A reason is required rather than optional — an unlock with no
 * recorded cause is the row an audit asks about and nobody can answer.
 */
export const unlockMarksSchema = z.object({
  ...batchTarget,
  reason: z.string().trim().min(3, 'Say why these marks are being unlocked').max(300),
});

/* -------------------------------------------------------------------------- */
/* Bulk import — §4.2                                                         */
/* -------------------------------------------------------------------------- */

/**
 * What the importer hands back for confirmation.
 *
 * Validation happens before this: the preview the person approves is already
 * the parsed, checked result, so confirming cannot introduce a row they never
 * saw. Rows that failed validation are reported and simply absent here —
 * §4.2's "without blocking successful rows".
 */
export const importMarksSchema = z.object({
  subject_map_id: z.uuid(),
  section_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  rows: z.array(activityMarkRowSchema).max(600),
});

export type ImportMarksInput = z.input<typeof importMarksSchema>;

/* -------------------------------------------------------------------------- */
/* Remarks — §5.4                                                             */
/* -------------------------------------------------------------------------- */

export const EXAM_REMARK_TYPES = ['subject_teacher', 'class_teacher', 'principal'] as const;

export const EXAM_REMARK_TYPE_LABELS: Record<(typeof EXAM_REMARK_TYPES)[number], string> = {
  subject_teacher: 'Subject teacher',
  class_teacher: 'Class teacher',
  principal: 'Principal',
};

/**
 * A short bank of openings — §5.4's "optional suggested-remark bank".
 *
 * Deliberately generic and deliberately short. A long list is scrolled past;
 * these are meant to be picked and then edited, which is what actually saves a
 * class teacher time on forty cards.
 */
export const EXAM_REMARK_SUGGESTIONS = [
  'A steady term. Keep it up.',
  'Works well and asks good questions.',
  'Has improved noticeably this term.',
  'Capable of more with consistent effort.',
  'Needs to complete work on time.',
  'Should ask for help sooner when stuck.',
  'A pleasure to teach.',
] as const;

/**
 * A remark kind: one of the three built-in voices, or a key the school defined.
 *
 * The enum was right while `exam_remarks` held exactly three kinds. 0367
 * widened it so a school can carry its own commentary — "Things I like", "My
 * favourite colours" — under the same versioning, scope and RLS, and this is
 * the matching widening on the way in.
 *
 * Still a SHAPE and not "any string": the key becomes a `$!cs_<key>` token on
 * the card, so one with a space or a capital in it is a token nobody can type,
 * and the database's own CHECK refuses it a moment later anyway. Failing here
 * means the form can mark the box instead of surfacing a constraint name.
 *
 * Whether the key is one the school actually DEFINED is not checked here — see
 * `saveRemark`, which has the school to check it against.
 */
export const remarkTypeSchema = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[a-z][a-z0-9_]*$/, 'A remark kind must be lower-case letters, digits and underscores');

export const saveRemarkSchema = z.object({
  exam_id: z.uuid(),
  student_id: z.uuid(),
  remark_type: remarkTypeSchema,
  subject_map_id: z
    .union([z.uuid(), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
  // The database caps this at 600 and refuses a blank; both are restated so a
  // form can mark the box rather than failing the save with a constraint name.
  text: z.string().trim().min(1, 'A remark cannot be empty').max(600),
});

export type SaveRemarkInput = z.input<typeof saveRemarkSchema>;

/**
 * A commentary field whose answer is a picture (0367's `image` type).
 *
 * The URL is stored in the same `text` column a sentence uses — the field's
 * declared type is what says which it is, and the card substitutes it into an
 * `<img src>` rather than printing it. 600 characters is the column's own cap
 * and a storage URL is nowhere near it; the limit is restated so the form can
 * mark the box rather than failing the save with a constraint name.
 *
 * `remark_type` deliberately does not accept the three built-in voices: a
 * subject teacher's remark is a sentence, and a picture filed under it would
 * print an address where a card expects prose.
 */
export const saveRemarkImageSchema = z.object({
  exam_id: z.uuid(),
  student_id: z.uuid(),
  remark_type: remarkTypeSchema.refine(
    (value) => !(EXAM_REMARK_TYPES as readonly string[]).includes(value),
    'A picture belongs to one of the school’s own commentary fields.',
  ),
  // A storage PATH since 0394 — `student-docs` is private and a public link to
  // a child's work no longer resolves. The tenancy check moved with it: the
  // action now requires the path to begin with the school's own id, which is a
  // stronger claim than the hostname test it replaced.
  image_url: z.string().min(1).max(600),
});

export type SaveRemarkImageInput = z.input<typeof saveRemarkImageSchema>;

/**
 * Where a commentary picture is filed — the same bucket a child's photograph
 * and documents already use, so a school clearing out a leaver's record does
 * not have a second place to remember.
 *
 * Declared HERE and not beside the action that writes it: a `'use server'`
 * module's exports must all be async functions, and a `const` exported from
 * one becomes a reference that is not a string at the other end — silently,
 * which is why `ci:boundaries` looks for it.
 */
export const REMARK_IMAGE_BUCKET = 'student-docs';

/* -------------------------------------------------------------------------- */
/* Publish — §6                                                               */
/* -------------------------------------------------------------------------- */

export const publishResultsSchema = z
  .object({
    exam_id: z.uuid(),
    class_id: z.uuid(),
    section_id: z
      .union([z.uuid(), z.literal(''), z.null()])
      .optional()
      .transform((value) => value || null),
    publish: z.boolean(),
    reason: z
      .union([z.string().trim().max(300), z.literal('')])
      .optional()
      .nullable()
      .transform((value) => value || null),

    /**
     * Which card design is being released — §5.1.
     *
     * Resolved on the server and stamped on the publication, so the design a
     * school approved is the design the family keeps seeing. Left empty it
     * means "whichever card resolves for this exam and class now", which is
     * the honest answer for a school with one design.
     */
    template_id: z
      .union([z.uuid(), z.literal(''), z.null()])
      .optional()
      .transform((value) => value || null),

    /**
     * When the family may see it. Empty means now.
     *
     * Carried as the browser's `datetime-local` string and turned into an
     * instant here rather than in the component, because a date typed into a
     * form and a date a database compares against `now()` are different things
     * and exactly one place should know it.
     */
    release_at: z
      .union([z.string().trim(), z.null()])
      .optional()
      .transform((value) => (value ? new Date(value).toISOString() : null))
      .refine((value) => value === null || !Number.isNaN(Date.parse(value)), {
        message: 'That is not a date and time',
      }),
  })
  /**
   * §6 calls un-publishing "un-publish/revise to correct an error". The error
   * is the point: a withdrawal with no recorded cause is the row a parent's
   * complaint turns into, and nobody can answer it. Releasing needs no reason —
   * the reason is that the results are ready.
   */
  .refine((values) => values.publish || (values.reason ?? '').length >= 3, {
    message: 'Say why the results are being withdrawn',
    path: ['reason'],
  })
  /**
   * A release time in the past would go live the moment it was saved and be
   * indistinguishable from somebody meaning to release now. 0140 refuses it in
   * the database too; this is here so the form can say so beside the field
   * instead of surfacing a raised exception as a toast.
   */
  .refine(
    (values) =>
      !values.release_at || Date.parse(values.release_at) > Date.now() - 5 * 60_000,
    { message: 'That time has already passed. Leave it empty to release now.', path: ['release_at'] },
  );

export type PublishResultsInput = z.input<typeof publishResultsSchema>;

/**
 * §6's optional notification, sent as a separate act from the release.
 *
 * ── Why it is not folded into publishing ─────────────────────────────────
 * Four hundred messages take time and cost money, and a school that publishes
 * at four o'clock may want to tell people in the morning. More importantly, a
 * release that half-failed to notify must be re-notifiable without being
 * re-released — `exam_publications.notified_at` records that it happened, and
 * this action refuses a second run unless somebody says to.
 */
export const notifyResultsSchema = z.object({
  exam_id: z.uuid(),
  class_id: z.uuid(),
  section_id: z
    .union([z.uuid(), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
  /** Send again to a group that has already been told. */
  resend: z.boolean().default(false),

  /**
   * How to tell them. At least one, because a send with no channel is a button
   * that reports success and does nothing.
   *
   *   sms   — the number the school dials
   *   email — the address on the guardian record
   *   app   — the bell inside the parent portal, which costs nothing and is
   *           the only one that cannot be undelivered
   */
  channels: z
    .array(z.enum(['sms', 'email', 'app']))
    .min(1, 'Choose at least one way to send this')
    .default(['sms', 'app']),

  /**
   * Whether the message carries the numbers or only the news.
   *
   * Off by default, and that default is a position rather than an oversight: a
   * phone is not always the parent's, and an SMS is not a private channel. A
   * school that wants the marks in the message can say so, and 0140 records
   * which way each run went out so the choice is answerable later.
   */
  include_marks: z.boolean().default(false),

  /** Whether the e-mail carries the rendered report card itself. */
  attach_card: z.boolean().default(false),

  /**
   * Queue the send for a moment instead of sending it now. The sweeper picks
   * it up; empty means send while somebody is watching.
   */
  schedule_for: z
    .union([z.string().trim(), z.null()])
    .optional()
    .transform((value) => (value ? new Date(value).toISOString() : null)),
});

export type NotifyResultsInput = z.input<typeof notifyResultsSchema>;
