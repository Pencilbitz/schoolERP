import { z } from 'zod';

import { PLAN_MODULE_WILDCARD } from '@/features/platform/plans/types';

const money = z
  .number({ error: 'Enter an amount' })
  .min(0, 'Cannot be negative')
  .max(99_999_999, 'That is larger than the column allows')
  // numeric(12,2) — anything finer is silently rounded by Postgres, so round here
  // where the operator can still see the result.
  .transform((value) => Math.round(value * 100) / 100);

/**
 * A quota that may be left blank to mean unlimited.
 *
 * Nullable but not optional: the field must be *present* and explicitly null, so
 * "unlimited" is a decision the form records rather than a key that fell off.
 */
const optionalQuota = z
  .number()
  .int('Whole numbers only')
  .min(0, 'Cannot be negative')
  .max(10_000_000)
  .nullable();

const requiredQuota = z
  .number({ error: 'Enter a number' })
  .int('Whole numbers only')
  .min(0, 'Cannot be negative')
  .max(10_000_000);

/**
 * Entitlements are shape-checked, not membership-checked.
 *
 * Rejecting anything outside the current page catalogue was the first instinct
 * and it is wrong: plans in this database already carry keys the catalogue does
 * not list (`reports`), so a strict check would make those plans uneditable —
 * an operator could not fix a price without first being forced to silently drop
 * an entitlement. The key format is enforced here and the editor shows any
 * unrecognised key explicitly, so removing one is a decision rather than a
 * side effect of saving.
 */
const modules = z
  .array(z.string().regex(/^[a-z0-9_*]+$/, 'Module keys are lowercase slugs'))
  .min(1, 'A plan must unlock at least one module')
  // ["*", "fees"] is ambiguous; the wildcard wins and the rest is noise.
  .transform((keys) => (keys.includes(PLAN_MODULE_WILDCARD) ? [PLAN_MODULE_WILDCARD] : keys));

const planFields = {
  name: z.string().trim().min(2, 'Give the plan a name').max(80),
  description: z.string().trim().max(400).optional().nullable(),
  priceMonthly: money,
  priceHalfYearly: money,
  priceYearly: money,
  maxStudents: optionalQuota,
  maxStaff: optionalQuota,
  storageQuotaMb: requiredQuota,
  smsQuota: requiredQuota,
  emailQuota: requiredQuota,
  modules,
  isActive: z.boolean(),
  sortOrder: z.number().int().min(0).max(9999),
};

/**
 * The code is set once and never edited.
 *
 * It is what filter links (`/master/tenants?plan=starter`), CSV exports and any
 * future price-book import key on. Renaming it would silently break every saved
 * link an operator has pasted into a ticket, so the edit form disables it and
 * `updatePlan` does not read it.
 */
export const createPlanSchema = z.object({
  ...planFields,
  code: z
    .string()
    .trim()
    .min(2, 'A plan code is required')
    .max(30)
    .regex(/^[a-z0-9_-]+$/, 'Lowercase letters, numbers, hyphens and underscores')
    .transform((value) => value.toLowerCase()),
});

export type CreatePlanInput = z.infer<typeof createPlanSchema>;

export const updatePlanSchema = z.object({ ...planFields, id: z.uuid() });

export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;

export const setPlanActiveSchema = z.object({
  id: z.uuid(),
  isActive: z.boolean(),
});

export const duplicatePlanSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(2, 'Give the copy a name').max(80),
  code: z
    .string()
    .trim()
    .min(2, 'A plan code is required')
    .max(30)
    .regex(/^[a-z0-9_-]+$/, 'Lowercase letters, numbers, hyphens and underscores')
    .transform((value) => value.toLowerCase()),
});

export type DuplicatePlanInput = z.infer<typeof duplicatePlanSchema>;

export const deletePlanSchema = z.object({ id: z.uuid() });
