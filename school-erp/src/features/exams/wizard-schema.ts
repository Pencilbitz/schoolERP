import { z } from 'zod';

import {
  EXAM_ASSESSMENT_TYPES,
  EXAM_ENTRY_MODES,
  GRADE_SCALE_KINDS,
} from '@/features/exams/masters-schema';
import { gradeBandSchema } from '@/features/exams/schema';

/**
 * The exam wizard — one payload, written in one act.
 *
 * ── Why this is not the existing setup schemas ────────────────────────────
 * `masters-schema.ts` describes what ONE form saves: a subject's calculation
 * rule, an activity's marks. That is the right shape for the setup screen,
 * where a school edits an exam that already exists and every save stands alone.
 *
 * A wizard is the opposite. Nothing it collects means anything on its own — an
 * activity with no subject map, a subject map with no exam — so it collects
 * the whole tree first and writes it once at the end. Half a wizard committed
 * is worse than none: the school gets an exam whose structure disagrees with
 * what they thought they had built, and no screen tells them which half landed.
 *
 * So the shapes here are nested, and the ids are absent — every row in this
 * payload is one this run is about to create.
 */

/* -------------------------------------------------------------------------- */
/* Step 1 — the exam itself                                                   */
/* -------------------------------------------------------------------------- */

const optionalDate = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date'), z.literal('')])
  .optional()
  .default('');

export const wizardBasicsSchema = z
  .object({
    name: z.string().trim().min(2, 'Give the exam a name').max(80),
    code: z.string().trim().max(20).optional().default(''),
    /** Null means "the session's default term", which `exams_fill_term` picks. */
    term_id: z.union([z.uuid(), z.literal('')]).optional().default(''),
    assessment_type: z.enum(EXAM_ASSESSMENT_TYPES).optional().nullable().default(null),
    /**
     * Where this assessment sits within its term — 0104's `exams.sort_order`,
     * asked for the first time by 0328.
     *
     * Blank means nought, which is what every exam built before 0328 carries.
     * A school that numbers its unit tests gets them listed in the order it
     * numbered them; a school that does not is exactly where it was.
     */
    sort_order: z
      .preprocess(
        (value) => (value === '' || value === undefined || value === null ? 0 : value),
        z.coerce.number<number>().int('Use a whole number').min(0).max(999),
      )
      .default(0),
    starts_on: optionalDate,
    ends_on: optionalDate,
    weightage: z.coerce.number<number>().min(0).max(100).default(100),
  })
  .refine(
    (values) => !values.starts_on || !values.ends_on || values.ends_on >= values.starts_on,
    { message: 'The exam cannot end before it starts', path: ['ends_on'] },
  );

export type WizardBasics = z.input<typeof wizardBasicsSchema>;

/* -------------------------------------------------------------------------- */
/* Step 3 — a column under a subject                                          */
/* -------------------------------------------------------------------------- */

/**
 * One column of the structure table — an `exam_activities` row to be.
 *
 * `converts_to` is the wizard's whole reason for existing in the user's words:
 * a paper written out of 40 that has to land on the report card out of 100.
 * Null means the raw mark counts as itself, which is the common case and so
 * the one an empty box has to mean.
 */
export const wizardColumnSchema = z
  .object({
    name: z.string().trim().min(1, 'Name the column').max(60),
    max_marks: z.coerce.number<number>().gt(0, 'A column needs a maximum above nought').max(1000),
    min_pass_marks: z
      .preprocess(
        (value) => (value === '' || value === undefined ? null : value),
        z.union([z.null(), z.coerce.number<number>().min(0).max(1000)]),
      )
      .default(null),
    converts_to: z
      .preprocess(
        (value) => (value === '' || value === undefined ? null : value),
        z.union([z.null(), z.coerce.number<number>().gt(0).max(1000)]),
      )
      .default(null),
    entry_mode: z.enum(EXAM_ENTRY_MODES).default('marks'),
    grade_scale_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().default(''),
    calc_included: z.boolean().default(true),
  })
  .refine((values) => values.min_pass_marks === null || values.min_pass_marks <= values.max_marks, {
    message: 'The pass mark cannot exceed the maximum',
    path: ['min_pass_marks'],
  });

export type WizardColumn = z.input<typeof wizardColumnSchema>;

/* -------------------------------------------------------------------------- */
/* Step 3 — a subject row                                                     */
/* -------------------------------------------------------------------------- */

/**
 * One row of the structure table — an `exam_subject_maps` row and its columns.
 *
 * ── "Total only" is not a separate shape ──────────────────────────────────
 * The wizard offers two words, Total and Split, because that is how a school
 * describes it. Underneath they are the same thing: Total is one column named
 * after the subject. Modelling it as a flag instead would mean the entry grid,
 * the recalculation and the report card each need a second path for the case
 * that is actually the SIMPLER one — and 0194's `exam_recalc_subject` already
 * sums whatever leaf columns it finds. One column is a valid answer to that.
 */
export const wizardSubjectSchema = z
  .object({
    /** The `class_subjects` allocation this subject is examined through (0126). */
    class_subject_id: z.uuid(),
    counts_to_total: z.boolean().default(true),
    entry_mode: z.enum(EXAM_ENTRY_MODES).default('marks'),
    grade_scale_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().default(''),
    pass_marks: z
      .preprocess(
        (value) => (value === '' || value === undefined ? null : value),
        z.union([z.null(), z.coerce.number<number>().min(0).max(1000)]),
      )
      .default(null),
    columns: z.array(wizardColumnSchema).min(1, 'A subject needs at least one column').max(20),
  })
  .refine(
    // 0192's CHECK, restated where the person choosing it is standing: a
    // grade carries no number, so there is nothing for the aggregate to add.
    (values) =>
      !values.counts_to_total ||
      values.entry_mode === 'marks' ||
      values.entry_mode === 'marks_and_grade',
    {
      message: 'A grade-only subject cannot count towards the total',
      path: ['counts_to_total'],
    },
  );

export type WizardSubject = z.input<typeof wizardSubjectSchema>;

/* -------------------------------------------------------------------------- */
/* The whole wizard                                                           */
/* -------------------------------------------------------------------------- */

export const wizardClassSchema = z.object({
  class_id: z.uuid(),
  subjects: z.array(wizardSubjectSchema).min(1, 'Pick at least one subject').max(40),
});

/** 0108's three voices, as the wizard offers them (0323). */
export const WIZARD_REMARK_TYPES = ['subject_teacher', 'class_teacher', 'principal'] as const;

export const examWizardSchema = z.object({
  basics: wizardBasicsSchema,
  classes: z.array(wizardClassSchema).min(1, 'Pick at least one class').max(30),
  /**
   * Which remarks the teachers will be asked to write.
   *
   * An empty array is allowed and means a card with no written remark — a real
   * choice for a nursery grade sheet, and the database agrees (0323). It is not
   * the same as "not decided", which is why the field is required here even
   * though every value in it is optional.
   */
  remark_types: z.array(z.enum(WIZARD_REMARK_TYPES)).max(3).default(['class_teacher']),
  /**
   * Open the exam for marks the moment it is built. A school that ran the
   * wizard has just described the whole assessment; making them find the
   * status button afterwards is a step that teaches nothing.
   */
  open_for_marks: z.boolean().default(false),
});

export type ExamWizardInput = z.input<typeof examWizardSchema>;

/* -------------------------------------------------------------------------- */
/* Creating a subject from inside the wizard                                  */
/* -------------------------------------------------------------------------- */

/**
 * §Step 2's "＋ New subject".
 *
 * The subject list is the school's ONE list (0126) — the same rows Settings
 * edits and the timetable reads. So this cannot write a private copy: it
 * creates the `subjects` row and the `class_subjects` allocation that the
 * Subjects screen would have created, which is exactly what the user asked
 * for when they said it should "automatically add in subject page also".
 */
export const wizardNewSubjectSchema = z.object({
  name: z.string().trim().min(1, 'Subject name is required').max(80),
  code: z.string().trim().max(12).optional().default(''),
  subject_type: z
    .enum(['core', 'elective', 'language', 'co_scholastic', 'non_scholastic'])
    .default('core'),
  /**
   * The two answers the Subjects screen has always asked for and this one used
   * to guess — `subjects.is_graded` and `subjects.is_active`, plus the list's
   * own `sort_order`.
   *
   * Optional, because the older wizard dialog asks three questions and posts
   * three; when they are absent `is_graded` is still derived from the type, as
   * it always was. The exam BUILD step asks all six, so a subject created from
   * inside an assessment is the same row as one created in Settings rather
   * than a thinner cousin of it — see `subject-fields.ts`.
   */
  is_graded: z.boolean().optional(),
  is_active: z.boolean().optional(),
  sort_order: z.coerce.number<number>().int().min(0).max(999).optional(),
  class_id: z.uuid('Pick a class'),
  section_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().default(''),
  /**
   * Optional rather than compulsory — `class_subjects.is_elective` (0015).
   *
   * It is a property of the ALLOCATION, not of the subject: French is an
   * elective in class 9 and compulsory in class 6, and the school's one
   * subject list cannot hold both answers. The wizard asks it here because the
   * person adding a subject to a class is the person who knows.
   */
  is_elective: z.boolean().optional().default(false),
});

export type WizardNewSubjectInput = z.input<typeof wizardNewSubjectSchema>;

/* -------------------------------------------------------------------------- */
/* Creating a grading scale from inside the wizard                            */
/* -------------------------------------------------------------------------- */

/**
 * §Step 2's "Build a custom scale".
 *
 * ── Why this is not `gradeScaleSchema` ────────────────────────────────────
 * That one describes the BANDS of a scale that already exists — the settings
 * screen picks the scale from a list and then edits what is in it, so the name
 * is somebody else's field. A wizard has no scale to edit: the school is
 * describing a new one, and a scale with no name is a row nobody can pick
 * again, which defeats the whole point of saving it for the next assessment.
 *
 * So the name is required here and optional there, and this writes the
 * `grade_scales` row as well as its bands.
 */
export const wizardGradeScaleSchema = z
  .object({
    name: z.string().trim().min(2, 'Give the scale a name').max(60),
    description: z.string().trim().max(160).optional().default(''),
    scale_kind: z.enum(GRADE_SCALE_KINDS).default('percent'),
    /**
     * Whether this becomes the school's default scale.
     *
     * Exactly one scale per school may be the default — a partial unique index
     * says so (0104) — so setting this un-sets whichever scale holds it now.
     * The action does both writes; the box here is only the request.
     */
    make_default: z.boolean().default(false),
    bands: z.array(gradeBandSchema).min(2, 'A scale needs at least two bands').max(20),
  })
  .superRefine((value, ctx) => {
    // The same two shape rules `gradeScaleSchema` states, restated because a
    // band cannot see the scale it is being saved into and 0192's trigger
    // refuses the mismatch at insert time — which is the end of a long form.
    value.bands.forEach((band, index) => {
      const hasRange = band.min_percent !== null && band.max_percent !== null;
      if (value.scale_kind === 'percent' && !hasRange) {
        ctx.addIssue({
          code: 'custom',
          message: 'A percentage band needs the marks it covers, from and to',
          path: ['bands', index, 'min_percent'],
        });
      }
      if (
        value.scale_kind === 'ordinal' &&
        (band.min_percent !== null || band.max_percent !== null)
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'A band on a list scale covers no range',
          path: ['bands', index, 'min_percent'],
        });
      }
    });
  });

export type WizardGradeScaleInput = z.input<typeof wizardGradeScaleSchema>;
