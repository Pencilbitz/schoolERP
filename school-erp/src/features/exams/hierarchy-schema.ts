import { z } from 'zod';

import {
  EXAM_CALC_METHODS,
  EXAM_ENTRY_MODES,
  isNumericEntryMode,
} from '@/features/exams/masters-schema';

/**
 * What the hierarchy canvas's panels accept.
 *
 * ── Why these are not in `masters-schema.ts` ──────────────────────────────
 * That file describes what the SETUP FORMS accept, one table at a time. This
 * describes what one NODE of the tree accepts, and a node is not a table: the
 * term panel writes `terms` and `exam_term_configs` from one submit, and the
 * assessment panel writes `exams` and, when the school groups its children,
 * `exam_assessment_groups` too. Keeping the node shapes here means the panel
 * binds to one schema per level rather than stitching three together at the
 * call site, and it means adding a field to a panel does not widen a schema a
 * different screen is also using.
 *
 * Every INPUT is the form's value shape — empty string rather than null for an
 * untouched box — for the same reason the masters schemas are: that is what a
 * controlled input hands back, and a schema that cannot accept it pushes the
 * conversion into every form.
 */

/* -------------------------------------------------------------------------- */
/* The pieces, shared by every level                                          */
/* -------------------------------------------------------------------------- */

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
 * An optional number.
 *
 * The null is matched before any coercion runs, because `Number('')` is 0 and
 * a union tries its branches in order — the bug `masters-schema.ts` documents
 * at length, which turned every blank box into a nought and had every save
 * refused by a `> 0` CHECK. Same spelling here for the same reason.
 */
const optionalNumber = (max: number) =>
  z.preprocess(
    (value) => (value === '' || value === undefined ? null : value),
    z.union([z.null(), z.coerce.number<number>().min(0).max(max)]),
  );

/** A percentage box. 0 is a real answer — "nothing is required to pass". */
const optionalPercent = optionalNumber(100);

/* -------------------------------------------------------------------------- */
/* The levels                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The six lanes the canvas draws, outermost first.
 *
 * `session` is the root and is never edited from a card — it is the year, and
 * the year is created in Academic Structure. It is in the list because the
 * lineage rail on the creation wizard counts from it.
 */
export const HIERARCHY_LEVELS = [
  'session',
  'term',
  'assessment',
  'subject',
  'activity',
  'rubric',
] as const;

export type HierarchyLevel = (typeof HIERARCHY_LEVELS)[number];

export const HIERARCHY_LEVEL_LABELS: Record<HierarchyLevel, string> = {
  session: 'Academic Session',
  term: 'Terms',
  assessment: 'Assessments',
  subject: 'Subjects',
  activity: 'Sub Activities',
  rubric: 'Rubrics',
};

/** What one of that lane's cards is, said in the singular. */
export const HIERARCHY_LEVEL_SINGULAR: Record<HierarchyLevel, string> = {
  session: 'academic session',
  term: 'term',
  assessment: 'assessment',
  subject: 'subject',
  activity: 'sub activity',
  rubric: 'rubric',
};

/**
 * The same, in the plural and in lower case — for counting.
 *
 * Kept beside the singular rather than derived by adding an "s", because
 * "sub activity" does not pluralise that way and a card footer reading
 * "2 sub activitys" is the kind of thing a school screenshots.
 */
export const HIERARCHY_LEVEL_PLURAL: Record<HierarchyLevel, string> = {
  session: 'academic sessions',
  term: 'terms',
  assessment: 'assessments',
  subject: 'subjects',
  activity: 'sub activities',
  rubric: 'rubrics',
};

/** What drilling into one of these finds. Null at the bottom of the tree. */
export const HIERARCHY_CHILD_LEVEL: Record<HierarchyLevel, HierarchyLevel | null> = {
  session: 'term',
  term: 'assessment',
  assessment: 'subject',
  subject: 'activity',
  activity: 'rubric',
  rubric: null,
};

/** `3 subjects`, `1 subject` — the count and its noun, agreeing. */
export function countOf(level: HierarchyLevel, n: number): string {
  return `${n} ${n === 1 ? HIERARCHY_LEVEL_SINGULAR[level] : HIERARCHY_LEVEL_PLURAL[level]}`;
}

/* -------------------------------------------------------------------------- */
/* Scholastic or not                                                          */
/* -------------------------------------------------------------------------- */

export const EXAM_SCHOLASTIC_TYPES = ['scholastic', 'co_scholastic'] as const;

export type ExamScholasticType = (typeof EXAM_SCHOLASTIC_TYPES)[number];

export const EXAM_SCHOLASTIC_TYPE_LABELS: Record<ExamScholasticType, string> = {
  scholastic: 'Scholastic',
  co_scholastic: 'Co-scholastic',
};

/* -------------------------------------------------------------------------- */
/* How several nodes at one level combine                                     */
/* -------------------------------------------------------------------------- */

export const HIERARCHY_CALC_METHODS = ['sum', 'average', 'best_of'] as const;

export const HIERARCHY_CALC_METHOD_LABELS: Record<
  (typeof HIERARCHY_CALC_METHODS)[number],
  string
> = {
  sum: 'Sum',
  average: 'Average',
  best_of: 'Best of',
};

export const HIERARCHY_ROUNDINGS = ['round_add', 'add_round'] as const;

export const HIERARCHY_ROUNDING_LABELS: Record<
  (typeof HIERARCHY_ROUNDINGS)[number],
  string
> = {
  round_add: 'Round & Add',
  add_round: 'Add & Round',
};

export const HIERARCHY_ROUNDING_HINTS: Record<
  (typeof HIERARCHY_ROUNDINGS)[number],
  string
> = {
  round_add:
    'Apply the rounding to each sub-level mark first, then add them. 4.6 and 3.7 round to 5 and 4, and add to 9.',
  add_round:
    'Add the sub-level marks as they are, then round the one total. 4.6 and 3.7 add to 8.3, which rounds to 8.',
};

/* -------------------------------------------------------------------------- */
/* Horizontal or vertical                                                     */
/* -------------------------------------------------------------------------- */

export const EXAM_TOTAL_METHODS = ['horizontal', 'vertical'] as const;

export type ExamTotalMethod = (typeof EXAM_TOTAL_METHODS)[number];

export const EXAM_TOTAL_METHOD_LABELS: Record<ExamTotalMethod, string> = {
  horizontal: 'Summing up the totals (Horizontal Total)',
  vertical: 'Summing up the constituents of the nodes (Vertical Total)',
};

/**
 * The two methods, worked through on the numbers a school will recognise.
 *
 * Written out rather than summarised because the difference is a single mark
 * and nobody believes a one-line description of it. The worked example is the
 * argument: same six marks, two answers, and the school picks the one their
 * previous card printed.
 */
export const EXAM_TOTAL_METHOD_HINTS: Record<ExamTotalMethod, string[]> = {
  horizontal: [
    'The total of a combining assessment is computed from the TOTALS of the assessments it combines.',
    'Unit Test 1 totals 51 and Unit Test 2 totals 54, so their average is 52.5 — 53 rounded.',
  ],
  vertical: [
    'The total of a combining assessment is computed from its own SUBJECT figures, each averaged first.',
    'English averages 15, Hindi 17 and Social 19, so the total is 51. But rounded for each subject it is 54.',
  ],
};

export const TOTAL_METHOD_EXAMPLE = {
  subjects: ['English', 'Hindi', 'Social'],
  unitTest1: [15, 17, 19],
  unitTest2: [16, 18, 20],
  average: [15.5, 17.5, 19.5],
  rounded: [15, 17, 19],
  totals: { unitTest1: 51, unitTest2: 54, average: 52.5, horizontal: 53, vertical: 54 },
} as const;

/* -------------------------------------------------------------------------- */
/* A term, as the panel edits it                                              */
/* -------------------------------------------------------------------------- */

/**
 * One submit writes two tables: the academic `terms` row for the name, the
 * dates and the weight, and the `exam_term_configs` row for everything the
 * examination module alone cares about (0372). The form does not know that and
 * should not have to.
 */
export const termNodeSchema = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1, 'Name the term').max(120),
    short_name: optionalText(24),
    sort_order: z.coerce.number<number>().int().min(0).max(999).default(0),
    start_date: optionalDate,
    end_date: optionalDate,
    weightage: z.coerce.number<number>().min(0).max(100).default(100),

    /**
     * Off, the attendance window IS the term's dates and the two boxes below
     * are ignored on save. Kept as a toggle rather than inferred from the boxes
     * being filled, so clearing the window is one click instead of two deletes.
     */
    attendance_differs: z.boolean().default(false),
    attendance_starts_on: optionalDate,
    attendance_ends_on: optionalDate,

    is_mandatory: z.boolean().default(false),
    hyphen_for_absentees: z.boolean().default(false),
    max_marks: optionalNumber(10_000),
    cut_off_percent: optionalPercent,
    grade_scale_id: optionalId,
  })
  .refine(
    (values) =>
      !values.start_date || !values.end_date || values.end_date >= values.start_date,
    { message: 'The term ends before it starts', path: ['end_date'] },
  )
  .refine(
    (values) =>
      !values.attendance_differs ||
      !values.attendance_starts_on ||
      !values.attendance_ends_on ||
      values.attendance_ends_on >= values.attendance_starts_on,
    { message: 'The window ends before it starts', path: ['attendance_ends_on'] },
  )
  /**
   * A window turned on and left blank is the setting that does nothing, which
   * is worse than not having it: the school believes attendance is being
   * counted over a period nobody ever typed.
   */
  .refine(
    (values) =>
      !values.attendance_differs ||
      Boolean(values.attendance_starts_on || values.attendance_ends_on),
    { message: 'Say when the attendance period runs', path: ['attendance_starts_on'] },
  );

export type TermNodeInput = z.input<typeof termNodeSchema>;

/* -------------------------------------------------------------------------- */
/* An assessment, as the panel edits it                                       */
/* -------------------------------------------------------------------------- */

export const assessmentNodeSchema = z
  .object({
    /** Blank creates. The wizard posts the same shape with no id. */
    id: z.union([z.uuid(), z.literal('')]).optional().default(''),
    term_id: z.uuid('Pick the term this sits under'),
    name: z.string().trim().min(1, 'Name the assessment').max(120),
    short_name: optionalText(24),
    sort_order: z.coerce.number<number>().int().min(0).max(999).default(0),
    starts_on: optionalDate,
    ends_on: optionalDate,

    scholastic_type: z.enum(EXAM_SCHOLASTIC_TYPES).default('scholastic'),
    /**
     * The Summative switch. Stored in `exams.assessment_type`, which has held
     * formative-or-summative since 0104 — a second boolean saying the same
     * thing would be two places to read and one to forget.
     */
    is_summative: z.boolean().default(false),
    is_mandatory: z.boolean().default(false),

    grade_scale_id: optionalId,
    /** Push this scale down onto every subject and activity beneath. */
    cascade_grade_scale: z.boolean().default(false),

    max_marks: optionalNumber(10_000),
    cut_off_percent: optionalPercent,
    hyphen_for_absentees: z.boolean().default(false),
    weightage: z.coerce.number<number>().min(0).max(100).default(100),
  })
  .refine(
    (values) => !values.starts_on || !values.ends_on || values.ends_on >= values.starts_on,
    { message: 'It ends before it starts', path: ['ends_on'] },
  );

export type AssessmentNodeInput = z.input<typeof assessmentNodeSchema>;

/* -------------------------------------------------------------------------- */
/* A subject, as the panel edits it                                           */
/* -------------------------------------------------------------------------- */

/**
 * The subject card is a `exam_subject_maps` row: WHICH subject it is was
 * decided when it was mapped, and is not editable here. What is editable is
 * everything about how it is marked in this assessment.
 */
export const subjectNodeSchema = z
  .object({
    id: z.uuid(),
    sort_order: z.coerce.number<number>().int().min(0).max(999).default(0),
    entry_mode: z.enum(EXAM_ENTRY_MODES).default('marks'),
    grade_scale_id: optionalId,
    max_marks: optionalNumber(10_000),
    pass_marks: optionalNumber(10_000),
    cut_off_percent: optionalPercent,
    is_mandatory: z.boolean().default(false),
    add_distinction: z.boolean().default(false),
    hyphen_for_absentees: z.boolean().default(false),
    counts_to_total: z.boolean().default(true),
    /**
     * How the subject's own figure is arrived at from its components — the
     * "Calculation Logic … of all the sub level" selector. `EXAM_CALC_METHODS`
     * rather than the group vocabulary, because this is 0105's column and a
     * subject can carry a custom formula where a group cannot.
     */
    calc_method: z.enum(EXAM_CALC_METHODS).default('sum'),
    best_of_n: optionalNumber(50),
  })
  .refine((values) => values.calc_method !== 'best_of' || (values.best_of_n ?? 0) > 0, {
    message: 'Say how many components count',
    path: ['best_of_n'],
  })
  /**
   * 0192's rule, repeated here because this panel can set both switches in one
   * submit. A grade that was typed has no numerator and no denominator, so a
   * subject built out of them cannot move a percentage.
   */
  .refine(
    (values) => isNumericEntryMode(values.entry_mode) || !values.counts_to_total,
    {
      message: 'A subject entered as a grade has no marks to add to the total',
      path: ['counts_to_total'],
    },
  )
  .refine(
    (values) =>
      values.max_marks === null ||
      values.pass_marks === null ||
      values.pass_marks <= values.max_marks,
    { message: 'The pass mark is above the maximum', path: ['pass_marks'] },
  );

export type SubjectNodeInput = z.input<typeof subjectNodeSchema>;

/** Just the calculation rule, for the Hierarchy tab's own selector. */
export const subjectCalcSchema = z
  .object({
    calc_method: z.enum(EXAM_CALC_METHODS).default('sum'),
    best_of_n: optionalNumber(50),
  })
  .refine((values) => values.calc_method !== 'best_of' || (values.best_of_n ?? 0) > 0, {
    message: 'Say how many components count',
    path: ['best_of_n'],
  });

/* -------------------------------------------------------------------------- */
/* A sub activity, as the panel edits it                                      */
/* -------------------------------------------------------------------------- */

export const activityNodeSchema = z
  .object({
    id: z.union([z.uuid(), z.literal('')]).optional().default(''),
    subject_map_id: z.uuid(),
    /** Null is a top-level component; set, it is a component of a component. */
    parent_id: optionalId,
    name: z.string().trim().min(1, 'Name the component').max(120),
    serial_no: z.coerce.number<number>().int().min(1).max(99).default(1),
    /**
     * Required, and greater than nought.
     *
     * `exam_activities.max_marks` carries `CHECK (max_marks > 0)`, and a blank
     * box coerces to 0 — so leaving it empty was refused by the database with
     * "Some values are outside the allowed range", which names neither the
     * field nor the rule. Said here instead, where the form can mark the box.
     */
    max_marks: z.coerce
      .number<number>()
      .gt(0, 'A component has to be out of something')
      .max(10_000),
    min_pass_marks: optionalNumber(10_000),
    converts_to: optionalNumber(10_000),
    grade_scale_id: optionalId,
    entry_mode: z
      .union([z.enum(EXAM_ENTRY_MODES), z.literal('')])
      .optional()
      .transform((value) => value || null),
    calc_included: z.boolean().default(true),
    is_mandatory: z.boolean().default(false),
    cut_off_percent: optionalPercent,
  })
  .refine(
    (values) => values.min_pass_marks === null || values.min_pass_marks <= values.max_marks,
    { message: 'The pass mark is above the maximum', path: ['min_pass_marks'] },
  );

export type ActivityNodeInput = z.input<typeof activityNodeSchema>;

/* -------------------------------------------------------------------------- */
/* A rubric, as the panel edits it                                            */
/* -------------------------------------------------------------------------- */

export const rubricNodeSchema = z.object({
  id: z.union([z.uuid(), z.literal('')]).optional().default(''),
  activity_id: z.uuid(),
  name: z.string().trim().min(1, 'Write the statement').max(300),
  serial_no: z.coerce.number<number>().int().min(1).max(99).default(1),
});

export type RubricNodeInput = z.input<typeof rubricNodeSchema>;

/* -------------------------------------------------------------------------- */
/* Grouping, at either level                                                  */
/* -------------------------------------------------------------------------- */

/**
 * "Group at same level" — the Hierarchy tab's switch.
 *
 * One shape for both levels, discriminated by `level`, because the panel draws
 * one form whichever card is open and the only difference is what the member
 * ids point at. The action splits them onto 0346's tables or 0372's.
 */
export const nodeGroupSchema = z
  .object({
    id: z.union([z.uuid(), z.literal('')]).optional().default(''),
    level: z.enum(['term', 'assessment']),
    /** The term the group lives in, for an assessment group. Blank for a term group. */
    parent_id: z.union([z.uuid(), z.literal('')]).optional().default(''),
    name: z.string().trim().min(1, 'Name the combined column').max(120),
    short_name: optionalText(24),
    converts_to: z.coerce.number<number>().min(0.01).max(10_000).default(100),
    calc_method: z.enum(HIERARCHY_CALC_METHODS).default('sum'),
    best_of_n: optionalNumber(50),
    rounding: z.enum(HIERARCHY_ROUNDINGS).default('round_add'),
    decimals: z.coerce.number<number>().int().min(0).max(3).default(0),
    cut_off_percent: optionalPercent,
    grade_scale_id: optionalId,
    is_session_level: z.boolean().default(false),
    sort_order: z.coerce.number<number>().int().min(0).max(999).default(0),
    is_active: z.boolean().default(true),
    member_ids: z.array(z.uuid()).min(2, 'A combined column needs at least two of them'),
  })
  .refine((values) => values.calc_method !== 'best_of' || (values.best_of_n ?? 0) > 0, {
    message: 'Say how many count',
    path: ['best_of_n'],
  })
  /**
   * An assessment group belongs to one term and its members are that term's
   * assessments — 0346's trigger. Said here so the panel can mark the field
   * rather than showing a constraint name after the save has half happened.
   */
  .refine((values) => values.level !== 'assessment' || values.parent_id !== '', {
    message: 'An assessment group sits inside a term',
    path: ['parent_id'],
  })
  .refine(
    (values) => values.calc_method !== 'best_of' || (values.best_of_n ?? 0) <= values.member_ids.length,
    { message: 'That is more than the group holds', path: ['best_of_n'] },
  );

export type NodeGroupInput = z.input<typeof nodeGroupSchema>;

/* -------------------------------------------------------------------------- */
/* The calculation method                                                     */
/* -------------------------------------------------------------------------- */

export const totalMethodSchema = z.object({
  /** Blank is the school-wide answer, used by every class without one. */
  class_id: z.union([z.uuid(), z.literal('')]).optional().default(''),
  method: z.enum(EXAM_TOTAL_METHODS).default('horizontal'),
});

export type TotalMethodInput = z.input<typeof totalMethodSchema>;
