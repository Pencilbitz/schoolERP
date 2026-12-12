import { z } from 'zod';

/**
 * Validation for the channel-partner module.
 *
 * Same two rules the onboarding schemas follow, for the same reasons:
 * optional text is `.nullish().or(z.literal(''))` because a form omits a blank
 * field rather than sending null for it (see [[zod-nullable-is-not-optional]]),
 * and the REAL refusals — a month already approved, a payout paid twice — live
 * in migration 0603's functions, where they hold for every caller.
 */

const text = (max: number) => z.string().trim().max(max).nullish().or(z.literal(''));

export const COMMISSION_KINDS = ['percent', 'per_student', 'flat'] as const;

export const partnerIdSchema = z.object({ partnerId: z.string().uuid() });

export const savePartnerSchema = z.object({
  partnerId: z.string().uuid().optional(),
  name: z.string().trim().min(2, 'Give the partner a name').max(160),
  kind: z.enum(['individual', 'firm']).default('individual'),
  status: z.enum(['active', 'paused', 'ended']).default('active'),

  contactName: text(120),
  email: z.string().trim().email('That is not an email address').max(160).nullish().or(z.literal('')),
  phone: text(32),
  address: text(400),
  city: text(80),
  stateCode: text(4),

  pan: text(12),
  gstin: text(20),
  bankAccountName: text(120),
  bankAccountNumber: text(40),
  bankIfsc: text(16),

  /*
    TDS on commission is a percentage withheld, so it cannot exceed the
    commission. 100 is nonsense in practice but is the only honest ceiling.
  */
  tdsPercent: z.coerce.number().min(0).max(100).default(0),

  defaultCommissionKind: z.enum(COMMISSION_KINDS).default('percent'),
  defaultCommissionValue: z.coerce.number().min(0).max(10_000_000).default(0),

  signedOn: z.string().trim().nullish().or(z.literal('')),
  notes: text(2000),
});

/** A percentage above 100 is somebody paying out more than they billed. */
export const commissionTermsSchema = z
  .object({
    purchaseOrderId: z.string().uuid(),
    partnerId: z.string().uuid().nullish().or(z.literal('')),
    commissionKind: z.enum(COMMISSION_KINDS).nullish().or(z.literal('')),
    commissionValue: z.coerce.number().min(0).max(10_000_000).nullish(),
    commissionPeriods: z.coerce.number().int().min(1).max(600).nullish(),
    commissionNote: text(500),
  })
  .refine(
    (value) =>
      !value.partnerId ||
      (Boolean(value.commissionKind) && value.commissionValue !== null && value.commissionValue !== undefined),
    { message: 'Say what the partner earns, and how much', path: ['commissionValue'] },
  )
  .refine(
    (value) =>
      value.commissionKind !== 'percent' ||
      value.commissionValue === null ||
      value.commissionValue === undefined ||
      value.commissionValue <= 100,
    { message: 'A share of the bill cannot be more than 100%', path: ['commissionValue'] },
  );

export const accrueSchema = z.object({
  asOf: z.string().trim().optional(),
  partnerId: z.string().uuid().optional(),
});

export const buildPayoutSchema = z.object({
  partnerId: z.string().uuid(),
  /** Any date inside the month; the function floors it. */
  month: z.string().trim().min(8),
});

export const payoutIdSchema = z.object({ payoutId: z.string().uuid() });

export const payPayoutSchema = z.object({
  payoutId: z.string().uuid(),
  paidOn: z.string().trim().min(8, 'When was it paid?'),
  method: z.enum(['bank_transfer', 'upi', 'cheque', 'cash', 'adjustment']),
  reference: text(80),
});

export const cancelPayoutSchema = z.object({
  payoutId: z.string().uuid(),
  reason: z.string().trim().min(5, 'Say why, in a few words').max(400),
});
