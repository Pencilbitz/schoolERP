import { z } from 'zod';

import { MASTER_SCHOOL_CODE } from '@/lib/auth/master-code';
import {
  APPLICATION_DOCUMENT_KINDS,
  PURCHASE_ORDER_DOCUMENT_KINDS,
} from '@/features/platform/onboarding/types';

/**
 * Validation for the onboarding sequence.
 *
 * ── Why almost everything here is optional ────────────────────────────────
 * An application is keyed over days, from a phone call, a site visit and a PDF
 * that arrives on Thursday. A form that refuses to save until every field is
 * present is a form nobody can use, so SAVING is permissive and SUBMITTING is
 * strict — and the strict check lives in `submit_school_application` in the
 * database, not here, because a row can reach `submitted` from more than this
 * one form. What this file guarantees is that nothing MALFORMED is stored:
 * a code that is not a code, an email that is not an email, a negative roll.
 *
 * ── `.optional()` and not `.nullable()` ───────────────────────────────────
 * These objects arrive from a form that simply omits a field the operator left
 * blank. A `.nullable()` schema rejects an ABSENT key — it accepts null, which
 * is not the same thing — and the toast then names fields the form does not
 * have. Every field below that may be left blank is `.optional()`, and the
 * empty string is accepted beside it because that is what an emptied input
 * actually submits.
 */

/**
 * Blank-or-value. The shape every optional text field on these forms takes.
 *
 * `.nullish()` as well as the empty string, because the two field components
 * disagree about what "empty" is: a text `Input` submits `''`, while a cleared
 * `SelectField` and an emptied number input both submit `null`. A schema that
 * accepts only one of them rejects half the form with a message about a field
 * the operator did not touch.
 */
const text = (max: number) => z.string().trim().max(max).nullish().or(z.literal(''));

const optionalEmail = z
  .union([z.literal(''), z.email('Enter a valid email address.')])
  .nullish();

/**
 * The school's code, which becomes `schools.code` at provisioning.
 *
 * Validated here as well as at provisioning because this is where it is first
 * typed, and discovering at the END of the sequence that the agreed code was
 * never available is the worst possible moment to find out.
 */
const schoolCode = z
  .string()
  .trim()
  .min(2, 'A school code needs at least 2 characters.')
  .max(20)
  .regex(/^[A-Za-z0-9-]+$/, 'Only letters, numbers and hyphens.')
  .transform((value) => value.toUpperCase())
  .refine((value) => value !== MASTER_SCHOOL_CODE, `"${MASTER_SCHOOL_CODE}" is reserved.`);

/** GST state code: the two digits that decide CGST+SGST versus IGST. */
const stateCode = z
  .string()
  .trim()
  .regex(/^\d{2}$/, 'A GST state code is two digits, like 33 for Tamil Nadu.')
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

const headcount = (label: string) =>
  z
    .number()
    .int(`${label} must be a whole number.`)
    .min(0, `${label} cannot be negative.`)
    .max(100_000, `${label} looks wrong.`)
    .nullish();

const isoDate = (message = 'Use a valid date.') =>
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, message);

/** An optional date: a `DateField` clears to `''`, a native one to `null`. */
const optionalIsoDate = isoDate().nullish().or(z.literal(''));

export const applicationDetailsSchema = z.object({
  schoolName: z.string().trim().min(2, 'The school name is required.').max(120),
  proposedCode: schoolCode.nullish().or(z.literal('')),
  board: text(60),
  subdomain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])?$/,
      'Lowercase letters, numbers and hyphens; must start and end with a letter or number.',
    )
    .nullish()
    .or(z.literal('')),

  addressLine1: text(160),
  addressLine2: text(160),
  city: text(80),
  state: text(80),
  stateCode,
  postalCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'An Indian PIN code is six digits.')
    .nullish()
    .or(z.literal('')),

  principalName: text(120),
  contactName: text(120),
  contactDesignation: text(80),
  contactEmail: optionalEmail,
  contactPhone: z
    .string()
    .trim()
    .regex(/^[0-9+\-\s()]{6,20}$/, 'Enter a valid phone number.')
    .nullish()
    .or(z.literal('')),
  website: text(160),

  legalName: text(160),
  gstin,
  pan,
  billingEmail: optionalEmail,

  expectedStudents: headcount('Expected students'),
  expectedStaff: headcount('Expected staff'),
  academicYear: text(20),
  planId: z.uuid().nullish().or(z.literal('')),
  notes: text(2000),
});

export const createApplicationSchema = applicationDetailsSchema;
export type CreateApplicationInput = z.infer<typeof createApplicationSchema>;

export const updateApplicationSchema = applicationDetailsSchema.extend({
  applicationId: z.uuid(),
});
export type UpdateApplicationInput = z.infer<typeof updateApplicationSchema>;

export const applicationIdSchema = z.object({ applicationId: z.uuid() });

export const reviewApplicationSchema = z
  .object({
    applicationId: z.uuid(),
    approve: z.boolean(),
    note: text(500),
  })
  .refine((value) => value.approve || Boolean(value.note && value.note.trim().length >= 5), {
    // The applicant is shown this sentence; "no" on its own is not a reason.
    message: 'Say why it is being rejected, in at least 5 characters.',
    path: ['note'],
  });
export type ReviewApplicationInput = z.infer<typeof reviewApplicationSchema>;

/**
 * The commercials.
 *
 * `firstInvoiceOn` is the answer to "when will invoicing start" and it is
 * required at DRAFT, not merely at approval: it anchors every service period
 * the generator will ever cut, so a purchase order without one is not a draft
 * of anything.
 */
export const purchaseOrderSchema = z.object({
  applicationId: z.uuid(),
  planId: z.uuid().nullish().or(z.literal('')),
  ratePerStudent: z
    .number({ error: 'Enter a rate per student.' })
    .min(0, 'A rate cannot be negative.')
    .max(1_000_000, 'That rate looks wrong.'),
  minimumStudents: headcount('The minimum'),
  billingCycle: z.enum(['monthly', 'half_yearly', 'yearly']),
  firstInvoiceOn: isoDate('Choose the date invoicing starts.'),
  contractStart: optionalIsoDate,
  contractEnd: optionalIsoDate,
  /*
    No `.default()` and no `.transform()` here, nor on `minimumStudents`.

    Either would make the schema's INPUT type differ from its OUTPUT type, and
    `useForm` is typed on one while `zodResolver` produces the other — which
    does not fail at the field that has the transform, it fails on every
    `control={form.control}` in the file with a wall of unrelated-looking
    generic errors. The two defaults (0 students, 15 days) are applied in
    `orderColumns` instead, which is the only place that writes them.
  */
  paymentTermsDays: z
    .number()
    .int()
    .min(0, 'Payment terms cannot be negative.')
    .max(180, 'Payment terms over 180 days need a different conversation.')
    .nullish(),
  estimatedStudents: headcount('Estimated students'),
  terms: text(4000),
  notes: text(2000),
});

export const createPurchaseOrderSchema = purchaseOrderSchema.refine(
  (value) => !value.contractEnd || !value.contractStart || value.contractEnd >= value.contractStart,
  { message: 'The contract cannot end before it starts.', path: ['contractEnd'] },
);
export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;

export const updatePurchaseOrderSchema = purchaseOrderSchema
  .omit({ applicationId: true })
  .extend({ purchaseOrderId: z.uuid() })
  .refine(
    (value) => !value.contractEnd || !value.contractStart || value.contractEnd >= value.contractStart,
    { message: 'The contract cannot end before it starts.', path: ['contractEnd'] },
  );
export type UpdatePurchaseOrderInput = z.infer<typeof updatePurchaseOrderSchema>;

export const purchaseOrderIdSchema = z.object({ purchaseOrderId: z.uuid() });

export const reviewPurchaseOrderSchema = z
  .object({
    purchaseOrderId: z.uuid(),
    approve: z.boolean(),
    note: text(500),
  })
  .refine((value) => value.approve || Boolean(value.note && value.note.trim().length >= 5), {
    message: 'Say why it is being rejected, in at least 5 characters.',
    path: ['note'],
  });
export type ReviewPurchaseOrderInput = z.infer<typeof reviewPurchaseOrderSchema>;

/**
 * Creating the tenant — the step the whole module gates.
 *
 * It takes the application rather than a pile of school fields, because every
 * one of those fields has already been keyed and approved. All that is still
 * missing is the administrator's login, which is deliberately NOT stored on the
 * application: a password that sat in a table for three weeks waiting for a
 * signature is a password that has leaked.
 */
export const provisionFromApplicationSchema = z.object({
  applicationId: z.uuid(),
  schoolCode,
  subdomain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])?$/,
      'Lowercase letters, numbers and hyphens; must start and end with a letter or number.',
    )
    .nullish()
    .or(z.literal('')),
  adminName: z.string().trim().min(2, 'The administrator’s name is required.').max(120),
  adminEmail: z.email('Enter a valid email address.'),
  adminPassword: z.string().min(8, 'Use at least 8 characters.'),
});
export type ProvisionFromApplicationInput = z.infer<typeof provisionFromApplicationSchema>;

/* -------------------------------------------------------------------------- */
/* Documents                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * 25 MB, matching the bucket's own `file_size_limit`.
 *
 * Checked here too so an oversized scan is refused with a sentence before it is
 * uploaded, rather than by storage with a 413 after the operator has waited.
 */
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

export const attachApplicationDocumentSchema = z.object({
  applicationId: z.uuid(),
  kind: z.enum(APPLICATION_DOCUMENT_KINDS),
  label: z.string().trim().min(2, 'Give the document a name.').max(120),
});

export const attachPurchaseOrderDocumentSchema = z.object({
  purchaseOrderId: z.uuid(),
  kind: z.enum(PURCHASE_ORDER_DOCUMENT_KINDS),
  label: z.string().trim().min(2, 'Give the document a name.').max(120),
});

export const documentIdSchema = z.object({ documentId: z.uuid() });

/* -------------------------------------------------------------------------- */
/* Invoice review                                                              */
/* -------------------------------------------------------------------------- */

export const reviewInvoiceSchema = z
  .object({
    invoiceId: z.uuid(),
    approve: z.boolean(),
    reason: text(500),
  })
  .refine((value) => value.approve || Boolean(value.reason && value.reason.trim().length >= 5), {
    message: 'Say why it is being rejected, in at least 5 characters.',
    path: ['reason'],
  });
export type ReviewInvoiceInput = z.infer<typeof reviewInvoiceSchema>;

export const generatePoInvoicesSchema = z.object({
  asOf: isoDate().optional(),
  purchaseOrderId: z.uuid().optional(),
});
