import { z } from 'zod';

import {
  CREDIT_NOTE_REASONS,
  DUNNING_CHANNELS,
  DUNNING_STAGES,
  PAYMENT_METHODS,
} from '@/features/platform/billing/types';

/** A positive money amount in rupees, to the paisa. */
const money = z
  .number({ error: 'Enter an amount.' })
  .positive('Amount must be greater than zero.')
  .max(100_000_000, 'That amount looks wrong.');

export const recordPaymentSchema = z.object({
  invoiceId: z.string().uuid(),
  amount: money,
  method: z.enum(PAYMENT_METHODS as unknown as [string, ...string[]]),
  reference: z.string().trim().max(120).optional().or(z.literal('')),
  receivedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.')
    .optional(),
});
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;

export const voidInvoiceSchema = z.object({
  invoiceId: z.string().uuid(),
  reason: z.string().trim().min(3, 'Give a reason.').max(300),
});

export const writeOffInvoiceSchema = z.object({
  invoiceId: z.string().uuid(),
  reason: z.string().trim().min(3, 'Give a reason.').max(300),
});

export const generateInvoicesSchema = z.object({
  /** Optional cut-off; defaults to today in the action. */
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.')
    .optional(),
});

export const issueCreditNoteSchema = z.object({
  invoiceId: z.string().uuid(),
  /** The credit before tax; tax is mirrored from the invoice it corrects. */
  amount: money,
  reasonCode: z.enum(CREDIT_NOTE_REASONS as unknown as [string, ...string[]]),
  reason: z.string().trim().max(300).optional().or(z.literal('')),
});
export type IssueCreditNoteInput = z.infer<typeof issueCreditNoteSchema>;

export const logDunningSchema = z.object({
  invoiceId: z.string().uuid(),
  stage: z.enum(DUNNING_STAGES as unknown as [string, ...string[]]),
  channel: z.enum(DUNNING_CHANNELS as unknown as [string, ...string[]]).optional(),
  note: z.string().trim().max(300).optional().or(z.literal('')),
});
export type LogDunningInput = z.infer<typeof logDunningSchema>;
