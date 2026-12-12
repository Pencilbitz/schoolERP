import { z } from 'zod';

import { GST_STATE_CODES } from '@/features/platform/settings/types';

/**
 * Validation for the platform's own settings and rate card.
 *
 * ── `.nullish().or(z.literal(''))` everywhere ─────────────────────────────
 * The same reason the onboarding schema gives: a text `Input` submits `''`
 * when emptied while a cleared `SelectField` and an emptied number input
 * submit `null`, and a schema that accepts only one of them rejects half the
 * form with a message about a field nobody touched. A `.nullable()` union
 * rejects an ABSENT key outright, which is not the same as accepting null.
 */

const text = (max: number) => z.string().trim().max(max).nullish().or(z.literal(''));

const STATE_CODES = GST_STATE_CODES.map((s) => s.code);

/**
 * The home state, as a code from the list rather than any two digits.
 *
 * `billing_settings.home_state_code` is the single value that decides CGST+SGST
 * versus IGST, and it sat NULL for the product's whole life because nothing
 * could set it. Accepting '99' here would replace one silent wrong answer with
 * another, so it is checked against the real 36.
 */
const homeStateCode = z
  .string()
  .trim()
  .refine((v) => v === '' || STATE_CODES.includes(v), 'Choose a state from the list.')
  .nullish()
  .or(z.literal(''));

const gstin = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/, 'That does not look like a GSTIN.')
  .nullish()
  .or(z.literal(''));

const pan = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'That does not look like a PAN.')
  .nullish()
  .or(z.literal(''));

const ifsc = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{4}0[A-Z\d]{6}$/, 'An IFSC is four letters, a zero, then six characters.')
  .nullish()
  .or(z.literal(''));

/**
 * A UPI address, which is what makes the invoice QR scannable-to-pay.
 *
 * Deliberately not an email regex: `eduorbiq@hdfcbank` has no dot and no TLD
 * and is a perfectly valid VPA, so an email check would reject every real one.
 */
const upiVpa = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9.\-_]{2,64}@[a-z][a-z0-9.\-]{1,63}$/, 'A UPI ID looks like name@bank.')
  .nullish()
  .or(z.literal(''));

const hsnSac = z
  .string()
  .trim()
  .regex(/^\d{4,8}$/, 'An HSN/SAC code is 4 to 8 digits.');

/** A GST percentage. Bounded at 100 so a fat finger cannot tax 1800%. */
const gstRate = z
  .number({ error: 'Enter a GST rate.' })
  .min(0, 'A tax rate cannot be negative.')
  .max(100, 'A tax rate over 100% is not a tax rate.');

export const updatePlatformSettingsSchema = z.object({
  sellerLegalName: z.string().trim().min(2, 'The legal name is required.').max(160),
  sellerGstin: gstin,
  sellerPan: pan,
  sellerAddressLine1: text(160),
  sellerAddressLine2: text(160),
  sellerCity: text(80),
  sellerState: text(80),
  sellerPostalCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'An Indian PIN code is six digits.')
    .nullish()
    .or(z.literal('')),
  sellerEmail: z.union([z.literal(''), z.email('Enter a valid email address.')]).nullish(),
  sellerPhone: text(32),
  sellerWebsite: text(120),

  gstEnabled: z.boolean(),
  gstRate,
  homeStateCode,
  hsnSac,

  invoicePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .min(1, 'The invoice prefix is required.')
    .max(10)
    .regex(/^[A-Z0-9/-]+$/, 'Letters, numbers, hyphens and slashes only.'),
  paymentTermsDays: z
    .number()
    .int()
    .min(0, 'Payment terms cannot be negative.')
    .max(180, 'Payment terms over 180 days need a different conversation.'),
  autoIssue: z.boolean(),
  meterUsage: z.boolean(),

  upiVpa,
  upiPayeeName: text(80),
  bankName: text(80),
  bankAccountName: text(120),
  bankAccountNumber: z
    .string()
    .trim()
    .regex(/^\d{6,20}$/, 'An account number is 6 to 20 digits.')
    .nullish()
    .or(z.literal('')),
  bankIfsc: ifsc,
  bankBranch: text(80),

  invoiceTerms: text(2000),
  invoiceNotes: text(2000),
});
export type UpdatePlatformSettingsInput = z.infer<typeof updatePlatformSettingsSchema>;

/* -------------------------------------------------------------------------- */
/* The rate card                                                               */
/* -------------------------------------------------------------------------- */

/**
 * A rate, to four decimal places.
 *
 * Bulk SMS is quoted in fractions of a paisa — ₹0.145 a message is an ordinary
 * figure on a reseller's card — which is why `billing_invoice_lines.unit_price`
 * was widened to `numeric(14,4)` in 0620. Rounding it to paisa here would
 * overcharge by up to 3% and, worse, produce a line that cannot be reconciled
 * against the rate the customer signed.
 */
const serviceRate = z
  .number({ error: 'Enter a rate.' })
  .min(0, 'A rate cannot be negative.')
  .max(1_000_000, 'That rate looks wrong.');

export const serviceCode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z][a-z0-9_]{1,38}$/,
    'A service code starts with a letter, then letters, numbers or underscores.',
  );

export const updateServiceRateSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(2, 'The service needs a name.').max(120),
  description: text(500),
  defaultRate: serviceRate,
  includedFree: z
    .number()
    .int('A free allowance must be a whole number.')
    .min(0, 'A free allowance cannot be negative.')
    .max(100_000_000, 'That allowance looks wrong.'),
  /** Blank means "use the platform's fallback rate". */
  gstRate: gstRate.nullish(),
  hsnSac: hsnSac.nullish().or(z.literal('')),
  unitLabel: z.string().trim().min(1, 'Name the unit — message, GB, student.').max(24),
  isActive: z.boolean(),
  billByDefault: z.boolean(),
});
export type UpdateServiceRateInput = z.infer<typeof updateServiceRateSchema>;

export const createServiceRateSchema = updateServiceRateSchema
  .omit({ id: true })
  .extend({
    code: serviceCode,
    kind: z.enum(['usage', 'fixed']),
    /*
      `subscription` is not offerable here and `usage` demands a meter.

      A new subscription-kind service would be a second per-student line with
      nowhere to take its price from — the roll price lives on the purchase
      order, not here. And a usage service whose metric is null can never
      produce a quantity, which the table's own check constraint also refuses;
      saying so in the form means the operator reads a sentence rather than a
      Postgres error.
    */
    usageMetric: z.enum(['sms', 'whatsapp', 'email', 'push', 'storage_gb']).nullish(),
  })
  .refine((v) => v.kind !== 'usage' || Boolean(v.usageMetric), {
    message: 'A metered service needs to say what it counts.',
    path: ['usageMetric'],
  })
  .refine((v) => v.kind !== 'fixed' || !v.usageMetric, {
    message: 'A one-off charge is not metered.',
    path: ['usageMetric'],
  });
export type CreateServiceRateInput = z.infer<typeof createServiceRateSchema>;

/* -------------------------------------------------------------------------- */
/* Services on one purchase order                                              */
/* -------------------------------------------------------------------------- */

export const addOrderServiceSchema = z.object({
  purchaseOrderId: z.uuid(),
  serviceCode,
  rate: serviceRate,
  includedFree: z
    .number()
    .int('A free allowance must be a whole number.')
    .min(0, 'A free allowance cannot be negative.')
    .max(100_000_000, 'That allowance looks wrong.')
    .nullish(),
  gstRate: gstRate.nullish(),
  hsnSac: hsnSac.nullish().or(z.literal('')),
  notes: text(500),
});
export type AddOrderServiceInput = z.infer<typeof addOrderServiceSchema>;

export const updateOrderServiceSchema = addOrderServiceSchema
  .omit({ purchaseOrderId: true, serviceCode: true })
  .extend({ id: z.uuid() });
export type UpdateOrderServiceInput = z.infer<typeof updateOrderServiceSchema>;

export const removeOrderServiceSchema = z.object({ id: z.uuid() });

/** Ask the meter what a school sent, without billing it. */
export const previewUsageSchema = z.object({
  purchaseOrderId: z.uuid(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.'),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.'),
});
