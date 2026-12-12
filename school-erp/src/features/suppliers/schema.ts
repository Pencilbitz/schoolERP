import { z } from 'zod';

export const supplierSchema = z.object({
  id: z.string().uuid().optional(),
  company_name: z.string().trim().min(2, 'Company name is required').max(150),
  company_website: z.union([z.literal(''), z.string().url('Invalid URL format')]).optional(),
  display_name: z.string().trim().max(100).optional(),
  supplier_reg_no: z.string().trim().max(50).optional(),
  authorized_signatory: z.string().trim().max(100).optional(),
  pan_no: z.string().trim().max(20).optional(),
  name_on_pan_card: z.string().trim().max(100).optional(),
  supplier_code: z.string().trim().min(2, 'Supplier code is required').max(50),
  registration_no: z.string().trim().max(50).optional(),
  contact_no: z.string().trim().max(50).optional(),
  contract_start_date: z.union([z.string(), z.null()]).optional(),
  contract_end_date: z.union([z.string(), z.null()]).optional(),
  bank_account_id: z.union([z.string().uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  head_office_address: z.string().trim().min(5, 'Head office address is required').max(500),
  phone_no: z.string().trim().max(50).optional(),
  mobile_no: z.string().trim().min(5, 'Mobile number is required').max(20),
  fax_no: z.string().trim().max(50).optional(),
  email_id: z.union([z.literal(''), z.string().email('Invalid email address')]).optional(),
  gst_no: z.string().trim().max(20).optional(),
  same_as_head_office: z.boolean().default(false),
  branch_address: z.string().trim().max(500).optional(),
  branch_phone_no: z.string().trim().max(50).optional(),
  branch_mobile_no: z.string().trim().max(20).optional(),
  branch_fax_no: z.string().trim().max(50).optional(),
  branch_email_id: z.union([z.literal(''), z.string().email('Invalid email address')]).optional(),
  status: z.boolean().default(true),
}).superRefine((data, ctx) => {
  if (data.contract_start_date && data.contract_end_date) {
    if (new Date(data.contract_end_date) < new Date(data.contract_start_date)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Contract end date cannot be before the start date",
        path: ["contract_end_date"]
      });
    }
  }
});

export type SupplierInput = z.input<typeof supplierSchema>;
export type SupplierOutput = z.output<typeof supplierSchema>;

export const supplierItemSchema = z.object({
  item_id: z.string().uuid(),
  // Add more fields if we track supplier-specific pricing, etc.
});

export type SupplierItemInput = z.input<typeof supplierItemSchema>;
