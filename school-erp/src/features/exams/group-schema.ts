import { z } from 'zod';

/**
 * A term-level assessment group — 0346 and 0347.
 *
 * "Unit Test 1 out of 50 and Unit Test 2 out of 50, printed on the Term 1 card
 * as one row per subject out of 50." The marks are already keyed; a group is a
 * reading of them, not a re-entry.
 */

export const GROUP_CALC_METHODS = ['sum', 'average', 'best_of'] as const;
export type GroupCalcMethod = (typeof GROUP_CALC_METHODS)[number];

export const GROUP_CALC_LABELS: Record<GroupCalcMethod, string> = {
  sum: 'Sum',
  average: 'Average',
  best_of: 'Best of',
};

/**
 * What each method does, in the words a school uses.
 *
 * Sum and average are the SAME NUMBER until the members are out of different
 * maxima, which is why the choice reads as a preference and is not one. The
 * hints say so, because a screen that offers two options and explains neither
 * has made the school guess.
 */
export const GROUP_CALC_HINTS: Record<GroupCalcMethod, string> = {
  sum: 'Marks added, then scaled. A paper out of 100 counts twice one out of 50.',
  average: 'Each assessment counts equally, whatever it is out of.',
  best_of: 'Only the best few count — "best three of four unit tests".',
};

export const GROUP_ROUNDINGS = ['add_round', 'round_add'] as const;
export type GroupRounding = (typeof GROUP_ROUNDINGS)[number];

export const GROUP_ROUNDING_LABELS: Record<GroupRounding, string> = {
  add_round: 'Add & round',
  round_add: 'Round & add',
};

export const GROUP_ROUNDING_HINTS: Record<GroupRounding, string> = {
  add_round: 'Combine first, round once at the end. 4.6 + 3.7 → 8.3 → 8.',
  round_add: 'Round each assessment first, then combine. 4.6, 3.7 → 5, 4 → 9.',
};

const optionalNumber = (max: number) =>
  z
    .preprocess(
      (value) => (value === '' || value === undefined || value === null ? null : value),
      z.union([z.null(), z.coerce.number<number>().min(0).max(max)]),
    )
    .default(null);

export const groupSchema = z
  .object({
    id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    term_id: z.uuid('Pick the term this group belongs to'),
    name: z.string().trim().min(2, 'Give the group a name').max(80),
    short_name: z.string().trim().max(20).optional().default(''),
    /** What the combined marks are shown out of. */
    converts_to: z.coerce
      .number<number>()
      .gt(0, 'A group needs a maximum above nought')
      .max(1000),
    calc_method: z.enum(GROUP_CALC_METHODS).default('sum'),
    best_of_n: z
      .preprocess(
        (value) => (value === '' || value === undefined || value === null ? null : value),
        z.union([z.null(), z.coerce.number<number>().int().min(1).max(20)]),
      )
      .default(null),
    rounding: z.enum(GROUP_ROUNDINGS).default('add_round'),
    decimals: z.coerce.number<number>().int().min(0).max(3).default(2),
    cut_off_percent: optionalNumber(100),
    grade_scale_id: z
      .union([z.uuid(), z.literal(''), z.null()])
      .optional()
      .transform((value) => value || null),
    sort_order: z.coerce.number<number>().int().min(0).max(999).default(0),
    is_active: z.boolean().default(true),
    /**
     * The assessments it combines.
     *
     * Two at least: a "group" of one is the assessment itself, which the card
     * can already print, and the school would be maintaining a second name for
     * the same column. The database does not refuse it — a group can be built
     * up over a term — but the screen that offers the act should not offer a
     * degenerate one.
     */
    exam_ids: z.array(z.uuid()).min(2, 'A group combines two assessments at least').max(20),
  })
  /*
   * `best_of` without an N is a rule with a hole in it, and an N on any other
   * method is a number nothing reads. The database CHECK says the same; this
   * says it where the box is, because a 23514 cannot point at a field.
   */
  .refine((values) => values.calc_method !== 'best_of' || values.best_of_n !== null, {
    message: 'Say how many of them count',
    path: ['best_of_n'],
  })
  .refine(
    (values) =>
      values.calc_method !== 'best_of' ||
      values.best_of_n === null ||
      values.best_of_n <= values.exam_ids.length,
    { message: 'That is more assessments than the group holds', path: ['best_of_n'] },
  );

export type GroupInput = z.input<typeof groupSchema>;
