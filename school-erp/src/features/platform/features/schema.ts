import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max).nullish().or(z.literal(''));

/**
 * A flag key, which is permanent.
 *
 * It appears in code as `feature_enabled('parent_wallet')`, so renaming one
 * means a deploy, not an edit — and a key that can be renamed in a form is a
 * key somebody will rename while the old string is still shipped.
 */
export const flagKey = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z][a-z0-9_.]{1,62}$/,
    'A key starts with a letter, then letters, numbers, underscores or dots.',
  );

const rolloutPercent = z
  .number({ error: 'Enter a rollout percentage.' })
  .int('Use a whole percentage.')
  .min(0, 'A rollout cannot be negative.')
  .max(100, 'A rollout cannot exceed 100%.');

/*
  No `.default([])` on `targetPlans`, deliberately.

  A default makes the schema's INPUT type differ from its OUTPUT type, and
  `useForm` is typed on one while `zodResolver` produces the other — which does
  not fail at the field carrying the default. It fails on every
  `control={form.control}` in the file at once, with a wall of generic errors
  naming the wrong lines. The purchase-order schema carries the same warning
  for the same reason. The empty array is applied in the action, which is the
  only place that writes it.
*/
export const createFlagSchema = z.object({
  key: flagKey,
  name: z.string().trim().min(2, 'Give the flag a name.').max(120),
  description: text(500),
  status: z.enum(['off', 'on', 'partial']),
  rolloutPercent,
  targetPlans: z.array(z.string().trim()).nullish(),
});
export type CreateFlagInput = z.infer<typeof createFlagSchema>;

export const updateFlagSchema = createFlagSchema.omit({ key: true }).extend({
  id: z.uuid(),
});
export type UpdateFlagInput = z.infer<typeof updateFlagSchema>;

export const archiveFlagSchema = z.object({
  id: z.uuid(),
  archived: z.boolean(),
});

/**
 * The kill switch, as its own action.
 *
 * Separate from `updateFlag` because it is the one thing somebody does in a
 * hurry, at night, with a site falling over — and an action that also carries
 * the name, the description, the rollout and the plan list can fail validation
 * on a field nobody touched. This one takes an id and nothing else.
 */
export const killFlagSchema = z.object({ id: z.uuid() });

export const upsertOverrideSchema = z.object({
  flagId: z.uuid(),
  schoolId: z.uuid(),
  enabled: z.boolean(),
  /*
    Five characters, matching the database's own check constraint. An override
    with no reason is a mystery in six weeks and the commonest cause of a flag
    nobody dares remove — so the rule lives in the table, and this is the
    sentence a person reads instead of a Postgres violation.
  */
  reason: z.string().trim().min(5, 'Say why this school is different, in at least 5 characters.').max(500),
  expiresOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.')
    .nullish()
    .or(z.literal('')),
});
export type UpsertOverrideInput = z.infer<typeof upsertOverrideSchema>;

export const removeOverrideSchema = z.object({ id: z.uuid() });

/** Ask the resolver directly: is this on for this school, and why? */
export const explainFlagSchema = z.object({
  key: flagKey,
  schoolId: z.uuid().nullish(),
});
