import { z } from 'zod';

import { SERIES_CATALOGUE } from '@/features/numbering/catalogue';

/**
 * What the numbering screen may post.
 *
 * The rule matches the CHECK constraint on `number_series` exactly — anything
 * printable — so a school sees a field error rather than a Postgres violation.
 *
 * Deliberately not the tidier alphabet this started as. Prefixes have been
 * free text on `admission_settings` since 0005, so a school may already be
 * numbering with something outside it, and a screen that refused to save a
 * prefix the school is currently USING would be a dead end: it would refuse the
 * unrelated change the school actually came to make. The screen suggests the
 * usual alphabet in its help text instead, where a suggestion belongs.
 */
const affix = z
  .string()
  .trim()
  .max(24, 'Use at most 24 characters')
  // \p{C} is every control and formatting character — a newline in a prefix is
  // a certificate number that cannot be printed or searched for.
  .regex(/^[^\p{C}]*$/u, 'Remove any line breaks or control characters');

/**
 * A named run, or the default one.
 *
 * `id` null is a run being created; `name` null is THE DEFAULT RUN — the one a
 * document falls back to when no target claims it. The two nulls are unrelated
 * and both are load-bearing, which is why neither is an empty string.
 */
export const numberSeriesSchema = z.object({
  id: z.uuid().nullable(),
  name: z
    .string()
    .trim()
    .min(1, 'Give this run a name')
    .max(40, 'Use at most 40 characters')
    .regex(/^[^\p{C}]*$/u, 'Remove any line breaks or control characters')
    .nullable(),
  /** How finely this run counts. Any combination, including none. */
  by_template: z.boolean(),
  by_class: z.boolean(),
  by_fee_type: z.boolean(),
  by_fee_category: z.boolean(),
  /**
   * Which documents this run claims. A document must match one target of every
   * KIND present here, so the list is an OR within a kind and an AND across
   * them — see `resolve_number_series` in 0094, and 0241 for the academic year,
   * which is a claim like the others rather than a way of counting.
   *
   * Capped because it is posted as one array and a school with a hundred
   * classes could otherwise send four hundred rows per save.
   */
  targets: z
    .array(
      z.object({
        kind: z.enum(['template', 'class', 'fee_type', 'fee_category', 'academic_session']),
        ref_id: z.uuid(),
      }),
    )
    .max(400, 'That is more targets than a single run can carry'),
  sort_order: z.coerce.number<number>().int().min(0).max(999),
  doc_type: z.enum(
    SERIES_CATALOGUE.map((entry) => entry.key) as [string, ...string[]],
    'That is not a document this school numbers',
  ),
  prefix: affix,
  suffix: affix,
  padding: z.coerce.number<number>().int().min(1, 'At least 1 digit').max(10, 'At most 10 digits'),
  /**
   * Where the counter is to be. For a series running one counter this is the
   * next number the school will see; for one running many it is where each new
   * counter begins, which is a different promise and is said differently on the
   * screen.
   */
  next_number: z.coerce.number<number>().int().min(1, 'Numbering starts at 1'),
  reset_period: z.enum(['never', 'yearly']),
});

export type NumberSeriesInput = z.infer<typeof numberSeriesSchema>;
