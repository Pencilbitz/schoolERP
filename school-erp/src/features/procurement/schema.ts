import { z } from 'zod';

export const purchaseConfigSchema = z.object({
  require_purchase_request: z.boolean().default(true),
  require_purchase_request_approval: z.boolean().default(true),
  require_quotation_request: z.boolean().default(true),
  require_quotation_request_approval: z.boolean().default(true),
  require_purchase_order: z.boolean().default(true),
  require_purchase_bill: z.boolean().default(true),
}).superRefine((data, ctx) => {
  // Nested hierarchy validation
  if (!data.require_purchase_request && data.require_purchase_request_approval) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Cannot require approval if Purchase Request is disabled",
      path: ["require_purchase_request_approval"]
    });
  }
  if (!data.require_quotation_request && data.require_quotation_request_approval) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Cannot require approval if Quotation Request is disabled",
      path: ["require_quotation_request_approval"]
    });
  }
});

export type PurchaseConfigInput = z.input<typeof purchaseConfigSchema>;

export const transactionDateSchema = z.object({
  transaction_type: z.enum(['sales', 'issue', 'grn', 'transfer']),
  no_limit: z.boolean().default(true),
  past_days: z.coerce.number().int().min(0).default(0),
  future_days: z.coerce.number().int().min(0).default(0),
});

export type TransactionDateInput = z.input<typeof transactionDateSchema>;

export const AUTO_NUMBERING_ENTITY_TYPES = [
  'PurchaseOrder',
  'GoodsReceiptNote',
  'Purchase',
  'SaleOrder',
  'SaleReturn',
  'Issue',
  'Payment',
  'Adjustment',
  'Requirement',
  'Quotation',
] as const;

export const autoNumberingSchema = z.object({
  entity_type: z.enum(AUTO_NUMBERING_ENTITY_TYPES),
  prefix: z.string().trim().max(10).optional().nullable(),
  starting_number: z.coerce.number().int().min(1, 'Must be at least 1'),
  number_length: z.coerce.number().int().min(1).max(10),
  separator: z.string().trim().max(5).default('-'),
  is_system_generated: z.boolean().default(true),
  is_active: z.boolean().default(true),
});

export type AutoNumberingInput = z.input<typeof autoNumberingSchema>;

export const approverSchema = z.object({
  id: z.string().uuid().optional(),
  user_id: z.string().uuid({ message: "Employee is required" }),
  department_id: z.string().uuid().optional().nullable(),
  approval_type: z.enum(['issue', 'purchase_order', 'quotation', 'requirement']),
  min_amount: z.coerce.number().min(0, "Amount cannot be negative").optional().nullable(),
  max_amount: z.coerce.number().min(0, "Amount cannot be negative").optional().nullable(),
}).superRefine((data, ctx) => {
  if (data.min_amount !== null && data.min_amount !== undefined && data.max_amount !== null && data.max_amount !== undefined) {
    if (data.min_amount > data.max_amount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Minimum amount cannot be greater than maximum",
        path: ["min_amount"]
      });
    }
  }
});

export type ApproverInput = z.input<typeof approverSchema>;
