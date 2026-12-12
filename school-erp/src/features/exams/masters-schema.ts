import { z } from 'zod';

/**
 * Examination masters — what the setup forms accept.
 *
 * EX-1 of docs/architecture/17-examination-module.md. Every schema's INPUT is
 * the form's value shape, because that is what `RecordManager` binds to, so
 * optional text uses a `'' → null` transform rather than a nullable field.
 *
 * The database still holds the invariants that matter — a serial number is
 * unique per subject, best-of-N needs an N — and these shapes exist so a form
 * can mark a field rather than failing a save with a constraint name.
 */

const optionalText = (max: number) =>
  z
    .union([z.string().trim().max(max), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null);

const optionalDate = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date'), z.literal('')])
  .optional()
  .nullable()
  .transform((value) => value || null);

const optionalId = z
  .union([z.uuid(), z.literal(''), z.null()])
  .optional()
  .transform((value) => value || null);

/**
 * An optional number, and the trap it exists to avoid.
 *
 * The obvious spelling — `union([coerce.number(), literal(''), null])` — reads
 * as "a number, or blank". It is not: `z.coerce.number()` runs `Number(value)`,
 * `Number('')` is **0**, and the union tries its branches in order. So every
 * empty box arrived as a nought, and `best_of_n` and `custom_out_of` both carry
 * `> 0` CHECK constraints — which means *every* save of a subject's calculation
 * rule was refused by the database with 23514, whatever the person had changed.
 *
 * The null is matched FIRST so coercion never sees it, and the preprocess folds
 * a form's empty string into the same null. `marks-schema.ts` learned this one
 * level down; this is the same bug in the file above it.
 */
const optionalNumber = (max: number) =>
  z.preprocess(
    (value) => (value === '' || value === undefined ? null : value),
    z.union([z.null(), z.coerce.number<number>().min(0).max(max)]),
  );

/* -------------------------------------------------------------------------- */
/* Terms and subjects are NOT defined here                                    */
/*                                                                            */
/* 0126 removed this module's parallel term and subject masters. A term is     */
/* created in Academic Structure and a subject in Settings, mapped to its      */
/* classes there — so a subject means the same thing on a timetable, in an     */
/* exam and on a report card. This file describes only what the examination    */
/* module itself owns.                                                        */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* How a thing is keyed — §13, §41, §42 (0192)                                */
/* -------------------------------------------------------------------------- */

export const EXAM_ENTRY_MODES = ['marks', 'grade', 'marks_and_grade', 'rating'] as const;

export type ExamEntryMode = (typeof EXAM_ENTRY_MODES)[number];

export const EXAM_ENTRY_MODE_LABELS: Record<ExamEntryMode, string> = {
  marks: 'Marks',
  grade: 'Grade only',
  marks_and_grade: 'Marks and grade',
  rating: 'Skill rating',
};

export const EXAM_ENTRY_MODE_HINTS: Record<ExamEntryMode, string> = {
  marks: 'A number out of the maximum. The grade on the report card is worked out from it.',
  grade: 'A grade picked from the scale. There is no number, so this cannot count towards the total.',
  marks_and_grade: 'A number, with the grade worked out from it — and overridable by hand.',
  rating: 'A grade scale used as a rating (Excellent / Good / …). Entered, never calculated.',
};

/** The two modes that produce a number, and so may be added up. 0192's CHECK. */
export const EXAM_NUMERIC_MODES: readonly ExamEntryMode[] = ['marks', 'marks_and_grade'];

export const isNumericEntryMode = (mode: ExamEntryMode | null | undefined) =>
  EXAM_NUMERIC_MODES.includes((mode ?? 'marks') as ExamEntryMode);

export const GRADE_SCALE_KINDS = ['percent', 'ordinal'] as const;

export const GRADE_SCALE_KIND_LABELS: Record<(typeof GRADE_SCALE_KINDS)[number], string> = {
  percent: 'Percentage bands',
  ordinal: 'A list to choose from',
};

export const GRADE_SCALE_KIND_HINTS: Record<(typeof GRADE_SCALE_KINDS)[number], string> = {
  percent: 'A1 91–100, A2 81–90 … A grade is worked out from a percentage.',
  ordinal: 'Excellent, Good, Needs improvement. Chosen by a teacher, never calculated.',
};

/* -------------------------------------------------------------------------- */
/* Grading scale master                                                       */
/* -------------------------------------------------------------------------- */

/**
 * `is_default` is deliberately absent. Making a scale the default also un-makes
 * the previous one, which is a second write on a second row — the form cannot
 * express that, so `setDefaultGradeScale` owns it and the partial unique index
 * never has to reject anything a person typed.
 */
export const gradeScaleMasterSchema = z.object({
  name: z.string().trim().min(1, 'Give the scale a name').max(60),
  description: optionalText(160),
  /**
   * An ordinal scale's bands carry no percentage range, so it can never be
   * returned by `grade_for()` — which is what stops a rating scale from
   * quietly grading a mark sheet. 0192.
   */
  scale_kind: z.enum(GRADE_SCALE_KINDS).default('percent'),
  is_active: z.boolean().default(true),
  sort_order: z.coerce.number<number>().int().min(0).default(0),
});

export type GradeScaleMasterInput = z.input<typeof gradeScaleMasterSchema>;

/* -------------------------------------------------------------------------- */
/* Assessment — the part of an exam that only exists now terms do              */
/* -------------------------------------------------------------------------- */

export const EXAM_ASSESSMENT_TYPES = ['formative', 'summative'] as const;

export const EXAM_ASSESSMENT_TYPE_LABELS: Record<
  (typeof EXAM_ASSESSMENT_TYPES)[number],
  string
> = {
  formative: 'Formative',
  summative: 'Summative',
};

export const assessmentPlacementSchema = z.object({
  exam_id: z.uuid(),
  term_id: z.uuid('Pick a term'),
  assessment_type: z
    .union([z.enum(EXAM_ASSESSMENT_TYPES), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
  sort_order: z.coerce.number<number>().int().min(0).default(0),
});

/* -------------------------------------------------------------------------- */
/* Subject mapping                                                            */
/* -------------------------------------------------------------------------- */

export const EXAM_CALC_METHODS = ['sum', 'weighted_average', 'best_of', 'custom'] as const;

export const EXAM_CALC_METHOD_LABELS: Record<(typeof EXAM_CALC_METHODS)[number], string> = {
  sum: 'Sum of activities',
  weighted_average: 'Weighted average',
  best_of: 'Best of N activities',
  custom: 'Custom formula',
};

/**
 * Bringing subjects into an assessment. §2.3 — the picker posts the whole
 * selection for one class at once, because "import subjects" is one act even
 * when it names six of them.
 */
export const importSubjectsSchema = z.object({
  exam_id: z.uuid(),
  /**
   * The `class_subjects` allocations to examine. Each already pins the class,
   * the section and the subject, so the class is not asked for separately — it
   * comes from the allocation and cannot disagree with it.
   */
  class_subject_ids: z.array(z.uuid()).min(1, 'Pick at least one subject').max(60),
});

export type ImportSubjectsInput = z.input<typeof importSubjectsSchema>;

export const subjectMapSchema = z
  .object({
    calc_method: z.enum(EXAM_CALC_METHODS).default('sum'),
    best_of_n: optionalNumber(50),
    /**
     * Activities are referred to by serial number — `a1`, `a2` — rather than by
     * name, because a serial number is already unique per subject at the
     * database level and a name is not, so renaming "Written" to "Written Test"
     * cannot quietly break a formula. `m1`, `m2` are what each is worth.
     */
    custom_formula: optionalText(300),
    custom_out_of: optionalNumber(1000),
    grade_scale_id: optionalId,
    pass_marks: optionalNumber(1000),
    counts_to_total: z.boolean().default(true),
    entry_mode: z.enum(EXAM_ENTRY_MODES).default('marks'),
    sort_order: z.coerce.number<number>().int().min(0).default(0),
  })
  /**
   * 0192's CHECK, said on the form so the person setting it up reads a sentence
   * rather than a constraint name. A grade that was typed has no numerator and
   * no denominator; a subject built out of them cannot move a percentage.
   */
  .refine(
    (values) => isNumericEntryMode(values.entry_mode) || !values.counts_to_total,
    {
      message: 'A subject entered as a grade has no marks to add to the total',
      path: ['counts_to_total'],
    },
  )
  .refine((values) => values.calc_method !== 'best_of' || (values.best_of_n ?? 0) > 0, {
    message: 'Say how many activities count',
    path: ['best_of_n'],
  })
  .refine(
    (values) => values.calc_method !== 'custom' || (values.custom_formula ?? '').length > 0,
    { message: 'A custom method needs a formula', path: ['custom_formula'] },
  )
  .refine((values) => values.calc_method !== 'custom' || (values.custom_out_of ?? 0) > 0, {
    message: 'Say what the formula’s result is out of',
    path: ['custom_out_of'],
  });

export type SubjectMapInput = z.input<typeof subjectMapSchema>;

/* -------------------------------------------------------------------------- */
/* Rank and pass/fail policy — §3.4 and §3.5                                  */
/* -------------------------------------------------------------------------- */

export const EXAM_RANK_SCOPES = ['class', 'section', 'subject'] as const;

export const EXAM_RANK_SCOPE_LABELS: Record<(typeof EXAM_RANK_SCOPES)[number], string> = {
  class: 'Across the class',
  section: 'Within each section',
  subject: 'Per subject only (no overall place)',
};

/* ---- 0348: what a rank is FROM, not only who it is among ---------------- */

export const EXAM_RANK_SOURCES = ['obtained', 'scaled'] as const;

export const EXAM_RANK_SOURCE_LABELS: Record<(typeof EXAM_RANK_SOURCES)[number], string> = {
  obtained: 'Obtained marks',
  scaled: 'Scaled marks',
};

export const EXAM_RANK_SOURCE_HINTS: Record<(typeof EXAM_RANK_SOURCES)[number], string> = {
  obtained:
    'The subject marks as they were scored. A 100-mark paper moves the order twice as far as a 50-mark one — a board total.',
  scaled:
    'Every subject brought to a common hundred first, so each counts the same however it was marked. The all-rounder’s order.',
};

export const EXAM_RANK_MEASURES = ['percent', 'marks'] as const;

export const EXAM_RANK_MEASURE_LABELS: Record<(typeof EXAM_RANK_MEASURES)[number], string> = {
  percent: 'Percentage',
  marks: 'Marks',
};

export const rankConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    scope: z.enum(EXAM_RANK_SCOPES).default('class'),
    exclude_co_scholastic: z.boolean().default(true),
    tie_break_subject_id: optionalId,
    /** A place inside each subject, published alongside the overall one. */
    subject_rank: z.boolean().default(false),
    marks_source: z.enum(EXAM_RANK_SOURCES).default('obtained'),
    measure: z.enum(EXAM_RANK_MEASURES).default('percent'),
    include_failed: z.boolean().default(true),
    passed_first: z.boolean().default(false),
    skip_ranks: z.boolean().default(true),
  })
  /**
   * Both rules are about a child who did not pass, and together they say
   * nothing: there is no order to put failed children last in when they are
   * not being ranked at all. Refused rather than quietly ignored, because a
   * saved setting that does nothing is one a school will believe is doing it.
   */
  .refine((values) => values.include_failed || !values.passed_first, {
    message: 'No student who failed is ranked, so there is no order to place them in',
    path: ['passed_first'],
  });

export type RankConfigInput = z.input<typeof rankConfigSchema>;

export const EXAM_PASS_MODES = ['each_subject', 'aggregate', 'both'] as const;

export const EXAM_PASS_MODE_LABELS: Record<(typeof EXAM_PASS_MODES)[number], string> = {
  each_subject: 'Pass every subject',
  aggregate: 'Reach the aggregate percentage',
  both: 'Pass every subject and reach the aggregate',
};

/* -------------------------------------------------------------------------- */
/* Rounding — 0337                                                            */
/* -------------------------------------------------------------------------- */

export const EXAM_ROUND_MODES = ['none', 'half_up', 'up', 'down'] as const;

export const EXAM_ROUND_MODE_LABELS: Record<(typeof EXAM_ROUND_MODES)[number], string> = {
  none: 'Do not round',
  half_up: 'Round half up',
  up: 'Always round up',
  down: 'Always round down',
};

export const EXAM_ROUND_MODE_HINTS: Record<(typeof EXAM_ROUND_MODES)[number], string> = {
  none: 'The percentage as computed, to two decimals. 89.46% is graded and printed as 89.46%.',
  half_up: 'Halfway goes up: 89.5 becomes 90, 89.49 becomes 89. What most boards state.',
  up: 'Anything above the whole number goes up: 89.01 becomes 90. A generous board.',
  down: 'The fraction is dropped: 89.99 becomes 89. A strict board.',
};

export const passFailConfigSchema = z
  .object({
    mode: z.enum(EXAM_PASS_MODES).default('each_subject'),
    /**
     * How the aggregate is rounded before it is graded and judged (0337). It
     * rides on the pass rule rather than in a table of its own because it is
     * the same question at the same scope: a class that judges results its own
     * way rounds them its own way, and one row resolves both.
     */
    min_subject_percent: z.coerce.number<number>().min(0).max(100).default(33),
    min_aggregate_percent: z.coerce.number<number>().min(0).max(100).default(33),
    grace_max_marks: z.coerce.number<number>().min(0).max(100).default(0),
    grace_max_subjects: z.coerce.number<number>().int().min(0).max(20).default(0),
    compartment_max_subjects: z.coerce.number<number>().int().min(0).max(20).default(0),
    label_pass: z.string().trim().min(1).max(30).default('Pass'),
    label_fail: z.string().trim().min(1).max(30).default('Fail'),
    label_compartment: z.string().trim().min(1).max(30).default('Compartment'),
  })
  .refine(
    (values) => values.grace_max_marks === 0 || values.grace_max_subjects > 0,
    {
      message: 'Grace marks that may be applied to no subject do nothing',
      path: ['grace_max_subjects'],
    },
  );

export type PassFailConfigInput = z.input<typeof passFailConfigSchema>;

/* -------------------------------------------------------------------------- */
/* Activity                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * §2.4. `serial_no` is unique per subject map in the database, and the action
 * turns that 23505 back into a message on this field — the UI still explains
 * itself, it is just no longer the only thing enforcing it.
 */
export const examActivitySchema = z
  .object({
    subject_map_id: z.uuid(),
    /**
     * The activity this one is a component of (0194). Empty is top-level. The
     * database owns the rules that matter — same subject, no cycles, three deep
     * at most, and a parent that already has marks cannot be split — and turns
     * each into a sentence the dialog shows.
     */
    parent_id: optionalId,
    name: z.string().trim().min(1, 'Give the activity a name').max(60),
    serial_no: z.coerce.number<number>().int().min(1, 'Serial numbers start at 1').max(99),
    max_marks: z.coerce.number<number>().gt(0, 'Max marks must be above zero').max(1000),
    min_pass_marks: optionalNumber(1000),
    converts_to: optionalNumber(1000),
    grade_scale_id: optionalId,
    /** Empty means "whatever the subject said" — the same inheritance as the scale. */
    entry_mode: z
      .union([z.enum(EXAM_ENTRY_MODES), z.literal(''), z.null()])
      .optional()
      .transform((value) => value || null),
    calc_included: z.boolean().default(true),
  })
  .refine(
    (values) => values.min_pass_marks == null || values.min_pass_marks <= values.max_marks,
    { message: 'The pass mark cannot be above the max', path: ['min_pass_marks'] },
  )
  /** 0192's CHECK again, one level down. */
  .refine(
    (values) => values.entry_mode == null || isNumericEntryMode(values.entry_mode) || !values.calc_included,
    {
      message: 'A component entered as a grade has no marks to add up',
      path: ['calc_included'],
    },
  );

export type ExamActivityInput = z.input<typeof examActivitySchema>;
