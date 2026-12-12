import { z } from 'zod';

import { SUBSCRIPTION_STATUSES } from '@/features/platform/subscriptions/types';

const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');

const optionalIsoDate = isoDate.nullable().optional().or(z.literal(''));

const amount = z
  .number({ error: 'Enter an amount' })
  .min(0, 'Cannot be negative')
  .max(99_999_999, 'That is larger than the column allows')
  .transform((value) => Math.round(value * 100) / 100);

const status = z.enum(SUBSCRIPTION_STATUSES as unknown as [string, ...string[]]);

/**
 * A subscription change is one decision, not four.
 *
 * Plan, cycle, price and status move together in practice — converting a trial
 * to an annual Growth plan at a negotiated price is a single act — so they are
 * validated and written as one. Splitting them into separate saves is how a
 * tenant ends up on a yearly plan at a monthly price.
 */
export const changeSubscriptionSchema = z
  .object({
    schoolId: z.uuid(),
    planId: z.uuid().nullable().optional().or(z.literal('')),
    billingCycle: z.enum(['monthly', 'half_yearly', 'yearly']),
    amount,
    status,
    renewsOn: optionalIsoDate,
    trialEndsOn: optionalIsoDate,
    note: z.string().trim().max(500).optional(),
  })
  .refine((values) => values.status !== 'trial' || Boolean(values.trialEndsOn), {
    message: 'A trial needs an end date',
    path: ['trialEndsOn'],
  })
  .refine((values) => values.status !== 'active' || Boolean(values.renewsOn), {
    message: 'An active subscription needs a renewal date',
    path: ['renewsOn'],
  });

export type ChangeSubscriptionInput = z.infer<typeof changeSubscriptionSchema>;

/** The one-click version of the same thing, for the row menu. */
export const extendTrialSchema = z.object({
  schoolId: z.uuid(),
  trialEndsOn: isoDate,
  note: z.string().trim().max(500).optional(),
});

export type ExtendTrialInput = z.infer<typeof extendTrialSchema>;

/**
 * A status change always carries a reason.
 *
 * Suspending a school stops its staff working; the next operator to look needs
 * to know whether that was a dunning step or a mistake. An unexplained status
 * change is indistinguishable from an outage.
 */
export const setSubscriptionStatusSchema = z.object({
  schoolId: z.uuid(),
  status,
  reason: z.string().trim().min(10, 'Give a reason of at least 10 characters').max(500),
});

export type SetSubscriptionStatusInput = z.infer<typeof setSubscriptionStatusSchema>;
