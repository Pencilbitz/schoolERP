import { z } from 'zod';

import {
  EXAM_ASSESSMENT_TYPES,
  EXAM_ROUND_MODES,
  GRADE_SCALE_KINDS,
} from '@/features/exams/masters-schema';

/**
 * Examinations — what the forms accept.
 *
 * The database holds the invariants that matter (a mark cannot exceed the
 * paper, absent and a mark are mutually exclusive, a locked exam refuses
 * changes). These are the shapes, restated so a form can mark a field rather
 * than failing a save with a constraint name.
 */

export const examSchema = z.object({
  name: z.string().trim().min(2, 'Give the exam a name').max(80),
  code: z.string().trim().max(20).optional().default(''),
  starts_on: z.string().trim().optional().default(''),
  ends_on: z.string().trim().optional().default(''),
  weightage: z.coerce.number().min(0).max(100).default(100),
  /**
   * Which term it sits under, and what kind of assessment it is.
   *
   * Both optional, and both omitted rather than nulled when the form leaves
   * them blank: `term_id` is filled by a trigger from the session's default
   * term, so sending an explicit null is not "let the database decide" — it is
   * a not-null violation. The plain create dialog asks for both now; it used to
   * ask for neither and drop every new assessment into whichever term the
   * session happened to call default, which is the correct guess for the first
   * assessment of the year and wrong for all the rest.
   */
  term_id: z.uuid().optional(),
  assessment_type: z.enum(EXAM_ASSESSMENT_TYPES).optional(),
});

export type ExamInput = z.input<typeof examSchema>;

export const examStatusSchema = z.object({
  id: z.uuid(),
  status: z.enum(['draft', 'open', 'locked', 'published']),
});

/**
 * One keyed mark.
 *
 * `marks` is nullable rather than defaulted to zero: an empty box is "not yet
 * entered", which is an ordinary state while a class is being keyed in, and it
 * must not be saved as a nought that reads as a failure.
 */
export const markSchema = z.object({
  student_id: z.uuid(),
  /**
   * ── The trap this shape exists to avoid ─────────────────────────────────
   * `z.coerce.number()` runs `Number(value)`, and `Number(null)` is **0**. So
   * `z.union([z.coerce.number(), z.null()])` — the obvious spelling — quietly
   * turns every empty box into a nought, which fails every child whose subject
   * the teacher has not reached yet.
   *
   * The whole point of this feature is that a blank is "not keyed in", so the
   * null is matched FIRST and coercion never sees it. The preprocess also
   * folds the empty string a form posts into the same null.
   */
  marks: z.preprocess(
    (value) => (value === '' || value === undefined ? null : value),
    z.union([z.null(), z.coerce.number().min(0).max(1000)]),
  ),
  is_absent: z.boolean().default(false),
});

export const saveMarksSchema = z.object({
  exam_id: z.uuid(),
  class_subject_id: z.uuid(),
  rows: z.array(markSchema).max(200),
});

export type SaveMarksInput = z.input<typeof saveMarksSchema>;

/**
 * The bands, saved as a set rather than one at a time.
 *
 * A grade scale is only meaningful whole: saving 90–100 A before deleting the
 * old 85–100 A+ leaves a percentage in two bands at once. So the screen posts
 * the entire scale and the action replaces it.
 */
/**
 * A band's percentage, or nothing at all — and the trap that made every list
 * scale unsavable.
 *
 * The obvious spelling is `z.union([z.coerce.number(), z.null()])`, and it does
 * not mean "a number, or blank": `z.coerce.number()` runs `Number(value)`,
 * `Number(null)` is **0**, and a union tries its branches in order. So an
 * ordinal band — which carries no range and sends `null` — arrived as a band
 * covering 0%, the `superRefine` below then read a 0 where it required a null,
 * and every rating scale the product offers as a starting point was refused
 * with "A band on a list scale covers no range" against the very fields the
 * form had left empty. Observed on DEMO, 2026-09-08: a named scale, no bands.
 *
 * The null is matched FIRST so coercion never sees it, and the preprocess folds
 * a form's empty string into the same null. `masters-schema.ts` documents this
 * exact trap one level up; this is the same bug, one file over.
 */
const optionalPercent = z.preprocess(
  (value) => (value === '' || value === undefined ? null : value),
  z.union([z.null(), z.coerce.number<number>().min(0).max(100)]),
);

export const gradeBandSchema = z
  .object({
    /**
     * 24 rather than 8, and that number was a bug rather than a limit.
     *
     * An ordinal band's grade IS its label — "Needs improvement" is seventeen
     * characters — so every list scale the product offers as a starting point
     * (the wizard's rating preset, the editor's, the create page's) was refused
     * by this line before it reached the database, which stores the column as
     * plain `text`. What landed was a named scale with no bands in it, which is
     * exactly the state the screens warn about.
     */
    grade: z.string().trim().min(1, 'Give the band a grade').max(24),
    /**
     * Null on an ordinal band (0192) — Excellent covers no range of marks.
     * Which shape is required is decided by the scale, in the superRefine
     * below, because a band cannot see the scale it belongs to.
     */
    min_percent: optionalPercent,
    max_percent: optionalPercent,
    grade_point: z.preprocess(
      (value) => (value === '' || value === undefined ? null : value),
      z.union([z.null(), z.coerce.number<number>().min(0).max(10)]),
    ),
    remark: z.string().trim().max(60).optional().default(''),
    /** Whether the band is a pass. Printed; the verdict still comes from the policy. */
    is_pass: z.boolean().optional().default(true),
    description: z.string().trim().max(120).optional().default(''),
    color: z
      .union([z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #16a34a'), z.literal('')])
      .optional()
      .default(''),
  })
  .refine(
    (band) =>
      band.min_percent === null ||
      band.max_percent === null ||
      band.max_percent >= band.min_percent,
    {
      message: 'The top of the band cannot be below its bottom',
      path: ['max_percent'],
    },
  );

export const gradeScaleSchema = z
  .object({
    scale_kind: z.enum(GRADE_SCALE_KINDS).default('percent'),
    /**
     * This scale's own rounding (0573), or absent to follow the result rule.
     *
     * It rides on the BANDS payload rather than on the scale's details form for
     * the reason the column exists: rounding is what decides which band a mark
     * lands in, so it is edited beside the boundaries it moves marks across,
     * and saved in the same act. `''` is the form's "follow the result rule",
     * folded to null here — the same `'' → null` transform the optional text
     * fields use, because a `<select>` cannot hold a null.
     */
    round_mode: z
      .union([z.enum(EXAM_ROUND_MODES), z.literal(''), z.null()])
      .optional()
      .transform((value) => value || null),
    round_decimals: z.preprocess(
      (value) => (value === '' || value === undefined ? null : value),
      z.union([z.null(), z.coerce.number<number>().int().min(0).max(2)]),
    ),
    bands: z.array(gradeBandSchema).max(20),
  })
  .superRefine((value, ctx) => {
    value.bands.forEach((band, index) => {
      const hasRange = band.min_percent !== null && band.max_percent !== null;
      if (value.scale_kind === 'percent' && !hasRange) {
        ctx.addIssue({
          code: 'custom',
          message: 'A percentage band needs the marks it covers, from and to',
          path: ['bands', index, 'min_percent'],
        });
      }
      if (value.scale_kind === 'ordinal' && (band.min_percent !== null || band.max_percent !== null)) {
        ctx.addIssue({
          code: 'custom',
          message: 'A band on a list scale covers no range',
          path: ['bands', index, 'min_percent'],
        });
      }
    });

    /*
      `grade_scales_rounding_whole` in the database refuses decimals with no
      mode beside them, because the engine reads the pair together — a scale
      stating only its decimals would have them inherited beside the pass
      rule's MODE, which is a rounding rule nobody chose. Caught here so the
      screen says it rather than the constraint name reaching a toast.
    */
    if (value.round_mode === null && value.round_decimals !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Choose a rounding rule, or leave the decimals alone and follow the result rule',
        path: ['round_decimals'],
      });
    }

    /*
      An ordinal scale has no percentage to round. Refused rather than ignored:
      a saved setting that does nothing is one a school will believe is doing it.
    */
    if (value.scale_kind === 'ordinal' && value.round_mode !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'A list scale is chosen from, not calculated from a percentage, so there is nothing to round',
        path: ['round_mode'],
      });
    }
  });

export type GradeScaleInput = z.input<typeof gradeScaleSchema>;
