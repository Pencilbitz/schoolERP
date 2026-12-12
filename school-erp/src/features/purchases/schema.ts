import { z } from 'zod';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value ? value : undefined));

/**
 * One ordered line. `total_price` is deliberately absent: the RPC derives it
 * from quantity, price, tax and discount, so a client-supplied figure would
 * only be a number the database is about to overwrite — and the two could
 * disagree in the window in between.
 */
export const PurchaseOrderItemSchema = z.object({
  item_id: z.string().uuid('Select an item'),
  ordered_quantity: z.number().positive('Quantity must be greater than 0'),
  unit_price: z.number().nonnegative('Rate must be ≥ 0'),
  tax_rate: z.number().min(0).max(100).default(0),
  discount_amount: z.number().nonnegative().default(0),
});

/**
 * What a person fills in to raise a purchase order (0085).
 *
 * No PO number and no totals: `inventory_create_purchase_order` assigns the
 * number from the school's own sequence and computes the money from the lines.
 * Status isn't here either — a new order is always a draft.
 */
export const PurchaseOrderSchema = z.object({
  supplier_id: z.string().uuid('Select a supplier'),
  store_id: z.string().uuid('Select a delivery store'),
  quotation_id: z.string().uuid().optional(),
  requirement_id: z.string().uuid().optional(),
  expected_delivery_date: z
    .string()
    .regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Pick a date')
    .optional()
    .transform((value) => (value ? value : undefined)),
  payment_terms: optionalText(200),
  delivery_terms: optionalText(200),
  reference_number: optionalText(50),
  currency: z.string().trim().min(1).max(3).default('INR'),
  notes: optionalText(500),
  items: z.array(PurchaseOrderItemSchema).min(1, 'At least one item is required'),
});

/**
 * The form's own shape, so a field carrying a `.default()` stays optional while
 * it is being filled in — the same `z.input` convention every other form in the
 * app follows. The parsed (`z.output`) shape is what the action works with.
 */
export type PurchaseOrderFormValues = z.input<typeof PurchaseOrderSchema>;
export type PurchaseOrderItemFormValues = z.input<typeof PurchaseOrderItemSchema>;
