import { z } from 'zod';

/**
 * Inventory module Zod schemas.
 *
 * Kept separate from `actions.ts` (which is `'use server'`) so client
 * components can import them without pulling server code.
 */

const optionalText = (max = 200) =>
  z.union([z.string().trim().max(max), z.literal(''), z.null()]).optional();

/* -------------------------------------------------------------------------- */
/* Enums                                                                      */
/* -------------------------------------------------------------------------- */

export const CATEGORY_TYPES = ['consumable', 'non_consumable', 'fixed_asset', 'perishable'] as const;
export const CATEGORY_TYPE_LABELS: Record<(typeof CATEGORY_TYPES)[number], string> = {
  consumable: 'Consumable',
  non_consumable: 'Non-Consumable',
  fixed_asset: 'Fixed Asset',
  perishable: 'Perishable',
};

export const STORE_TYPES = ['central', 'departmental', 'kitchen', 'asset_store'] as const;
export const STORE_TYPE_LABELS: Record<(typeof STORE_TYPES)[number], string> = {
  central: 'Central',
  departmental: 'Departmental',
  kitchen: 'Kitchen',
  asset_store: 'Asset Store',
};

export const ITEM_TYPES = ['general', 'asset', 'service'] as const;
export const ITEM_TYPE_LABELS: Record<(typeof ITEM_TYPES)[number], string> = {
  general: 'General',
  asset: 'Asset',
  service: 'Service',
};

export const UOMS = [
  'Pcs', 'Nos', 'Kg', 'Gm', 'Ltr', 'Ml', 'Mtr', 'Cm',
  'Box', 'Pack', 'Pair', 'Set', 'Dozen', 'Ream', 'Roll', 'Bundle',
] as const;

/* -------------------------------------------------------------------------- */
/* Category                                                                   */
/* -------------------------------------------------------------------------- */

export const categorySchema = z.object({
  code: z.string().trim().min(1, 'Code is required').max(20),
  name: z.string().trim().min(2, 'Name is required').max(100),
  category_type: z.enum(CATEGORY_TYPES).default('consumable'),
  description: optionalText(500),
  is_active: z.boolean().default(true),
});

export type CategoryInput = z.input<typeof categorySchema>;

/* -------------------------------------------------------------------------- */
/* Sub-Category                                                               */
/* -------------------------------------------------------------------------- */

export const subCategorySchema = z.object({
  category_id: z.string().uuid('Select a category'),
  code: z.string().trim().min(1, 'Code is required').max(20),
  name: z.string().trim().min(2, 'Name is required').max(100),
  default_reorder_level: z.coerce.number().int().nonnegative().nullable().default(null),
  default_reorder_qty: z.coerce.number().int().nonnegative().nullable().default(null),
  is_active: z.boolean().default(true),
});

export type SubCategoryInput = z.input<typeof subCategorySchema>;

/* -------------------------------------------------------------------------- */
/* Item Master                                                                */
/* -------------------------------------------------------------------------- */

export const itemSchema = z.object({
  code: z.string().trim().min(1, 'Code is required').max(30),
  name: z.string().trim().min(2, 'Name is required').max(200),
  category_id: z.string().uuid('Select a category'),
  sub_category_id: z.union([z.string().uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  uom: z.string().trim().min(1, 'UOM is required').max(20).default('Pcs'),
  secondary_uom: optionalText(20),
  conversion_factor: z.coerce.number().positive().nullable().default(null),
  hsn_sac: optionalText(20),
  tax_percent: z.coerce.number().nonnegative().max(100).default(0),
  item_type: z.enum(ITEM_TYPES).default('general'),
  reorder_level: z.coerce.number().int().nonnegative().nullable().default(null),
  reorder_qty: z.coerce.number().int().nonnegative().nullable().default(null),
  min_stock: z.coerce.number().int().nonnegative().nullable().default(null),
  max_stock: z.coerce.number().int().nonnegative().nullable().default(null),
  purchase_rate: z.coerce.number().nonnegative().nullable().default(null),
  // Transformed to null on blank, not left as '': 0080 puts a real
  // unique(school_id, barcode) constraint on this column, and Postgres only
  // treats multiple NULLs as distinct — multiple ''s would collide.
  barcode: optionalText(50).transform((v) => (v === '' ? null : v)),
  is_perishable: z.boolean().default(false),
  shelf_life_days: z.coerce.number().int().positive().nullable().default(null),
  image_url: optionalText(500),
  description: optionalText(2000),
  // The column `0191` adds (it was 0096, which never ran because its number was
  // already taken). ItemDetailsForm has always rendered a "Show online" switch
  // bound to `item.show_online`; without the field here the form could not type
  // it and `createItemWithDetails` could not satisfy the insert, because
  // `show_online` is NOT NULL on InventoryItemRow.
  show_online: z.boolean().default(false),
  is_active: z.boolean().default(true),
  asset_type: z.enum(['saleable', 'fixed', 'consumable']).optional(),
  grade_id: z.union([z.string().uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  selling_price: z.coerce.number().nonnegative().nullable().default(null),
  tax_applicable: z.boolean().default(false),
  tax_rate_id: z.union([z.string().uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  autonumber_enabled: z.boolean().default(false),
  autonumber_prefix: optionalText(10),
  autonumber_variable: optionalText(20),
  autonumber_suffix: optionalText(10),
  allow_zero_stock_transaction: z.boolean().default(false),
});

export const itemVariantSchema = z.object({
  variant_name: z.string().trim().min(1, 'Variant Name is required').max(100),
  sku: z.string().trim().min(1, 'SKU is required').max(50),
  attribute_name: z.string().trim().min(1, 'Attribute is required').max(50),
  attribute_value: z.string().trim().min(1, 'Value is required').max(50),
  price: z.coerce.number().nonnegative(),
  stock: z.coerce.number().int().nonnegative().default(0),
});

export type ItemVariantInput = z.input<typeof itemVariantSchema>;

export const itemTagSchema = z.object({
  tag: z.string().trim().min(1).max(50),
});

export type ItemTagInput = z.input<typeof itemTagSchema>;

export const createItemWithDetailsSchema = z.object({
  item: itemSchema,
  variants: z.array(itemVariantSchema).optional(),
  tags: z.array(itemTagSchema).optional(),
});


export type ItemInput = z.input<typeof itemSchema>;

/* -------------------------------------------------------------------------- */
/* Store Master                                                               */
/* -------------------------------------------------------------------------- */

export const storeSchema = z.object({
  code: z.string().trim().min(1, 'Code is required').max(20),
  name: z.string().trim().min(2, 'Name is required').max(100),
  store_type: z.enum(STORE_TYPES).default('central'),
  location: optionalText(200),
  incharge_staff_id: z.union([z.string().uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  allow_negative_stock: z.boolean().default(false),
  is_active: z.boolean().default(true),
});

export type StoreInput = z.input<typeof storeSchema>;

/* -------------------------------------------------------------------------- */
/* Item–Store Mapping (with opening stock)                                    */
/* -------------------------------------------------------------------------- */

export const itemStoreSchema = z.object({
  item_id: z.string().uuid('Select an item'),
  store_id: z.string().uuid('Select a store'),
  opening_qty: z.coerce.number().nonnegative().default(0),
  opening_rate: z.coerce.number().nonnegative().default(0),
  reorder_level: z.coerce.number().int().nonnegative().nullable().default(null),
  reorder_qty: z.coerce.number().int().nonnegative().nullable().default(null),
  batch_no: optionalText(50),
  expiry_date: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()]).optional().transform((v) => v || null),
  is_active: z.boolean().default(true),
});

export type ItemStoreInput = z.input<typeof itemStoreSchema>;

/** Schema for updating opening stock on an existing mapping. */
export const openingStockSchema = z.object({
  opening_qty: z.coerce.number().nonnegative('Quantity must be ≥ 0'),
  opening_rate: z.coerce.number().nonnegative('Rate must be ≥ 0'),
  batch_no: optionalText(50),
  expiry_date: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()]).optional().transform((v) => v || null),
});

export type OpeningStockInput = z.input<typeof openingStockSchema>;

/* -------------------------------------------------------------------------- */
/* Kit Master                                                                 */
/* -------------------------------------------------------------------------- */

export const KIT_ASSEMBLY_TYPES = ['de_kit', 'pre_assembled'] as const;
export const KIT_ASSEMBLY_TYPE_LABELS: Record<(typeof KIT_ASSEMBLY_TYPES)[number], string> = {
  de_kit: 'De-kit on issue',
  pre_assembled: 'Pre-assembled stock',
};

export const kitLineSchema = z.object({
  item_id: z.string().uuid('Select an item'),
  quantity: z.coerce.number().positive('Quantity must be greater than 0'),
});

export type KitLineInput = z.input<typeof kitLineSchema>;

export const kitSchema = z.object({
  code: z.string().trim().min(1, 'Code is required').max(20),
  name: z.string().trim().min(2, 'Name is required').max(100),
  description: optionalText(500),
  assembly_type: z.enum(KIT_ASSEMBLY_TYPES).default('de_kit'),
  is_active: z.boolean().default(true),
  items: z.array(kitLineSchema).min(1, 'Add at least one component'),
});

export type KitInput = z.input<typeof kitSchema>;

/* -------------------------------------------------------------------------- */
/* Recipe Master                                                              */
/* -------------------------------------------------------------------------- */

export const recipeLineSchema = z.object({
  item_id: z.string().uuid('Select an item'),
  quantity: z.coerce.number().positive('Quantity must be greater than 0'),
});

export type RecipeLineInput = z.input<typeof recipeLineSchema>;

export const recipeSchema = z.object({
  code: z.string().trim().min(1, 'Code is required').max(20),
  name: z.string().trim().min(2, 'Name is required').max(100),
  category_id: z.union([z.string().uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  yield_qty: z.coerce.number().positive('Yield must be greater than 0').default(1),
  yield_uom: z.string().trim().min(1, 'UOM is required').max(20).default('Pcs'),
  preparation_instructions: optionalText(5000),
  is_active: z.boolean().default(true),
  ingredients: z.array(recipeLineSchema).min(1, 'Add at least one ingredient'),
});

export type RecipeInput = z.input<typeof recipeSchema>;

/* -------------------------------------------------------------------------- */
/* Item Transfer                                                              */
/*                                                                             */
/* A transfer is a document, not a single instant move: it carries several    */
/* items and travels draft → pending → approved → in_transit → completed (or  */
/* off to cancelled/rejected along the way). All of that is enforced again in  */
/* `inventory_transition_item_transfer` (0078) — this schema only keeps the   */
/* obviously-wrong shapes (empty item list, same source and destination, a    */
/* duplicated item) out of the request in the first place.                    */
/* -------------------------------------------------------------------------- */

export const TRANSFER_STATUSES = [
  'draft', 'pending', 'approved', 'in_transit', 'completed', 'cancelled', 'rejected',
] as const;
export const TRANSFER_STATUS_LABELS: Record<(typeof TRANSFER_STATUSES)[number], string> = {
  draft: 'Draft',
  pending: 'Pending Approval',
  approved: 'Approved',
  in_transit: 'In Transit',
  completed: 'Completed',
  cancelled: 'Cancelled',
  rejected: 'Rejected',
};

export const TRANSFER_PRIORITIES = ['normal', 'high', 'urgent'] as const;
export const TRANSFER_PRIORITY_LABELS: Record<(typeof TRANSFER_PRIORITIES)[number], string> = {
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

const isoDateString = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');

export const itemTransferLineSchema = z.object({
  item_id: z.string().uuid('Select an item'),
  quantity: z.coerce.number().positive('Quantity must be greater than 0'),
  unit: optionalText(20),
  batch_number: optionalText(50),
  expiry_date: z.union([isoDateString(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  notes: optionalText(200),
});

export type ItemTransferLineInput = z.input<typeof itemTransferLineSchema>;

export const itemTransferSchema = z
  .object({
    from_store_id: z.string().uuid('Select a source store'),
    to_store_id: z.string().uuid('Select a destination store'),
    transfer_date: isoDateString(),
    priority: z.enum(TRANSFER_PRIORITIES).default('normal'),
    notes: optionalText(1000),
    items: z.array(itemTransferLineSchema).min(1, 'Add at least one item'),
  })
  .refine((v) => v.from_store_id !== v.to_store_id, {
    message: 'Source and destination store must be different',
    path: ['to_store_id'],
  })
  .refine(
    (v) => {
      const seen = new Set<string>();
      for (const line of v.items) {
        const key = `${line.item_id}:${line.batch_number ?? ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
      }
      return true;
    },
    {
      message: 'Each item with the same batch can appear only once. Update its quantity instead.',
      path: ['items'],
    },
  );

export type ItemTransferInput = z.input<typeof itemTransferSchema>;

export const TRANSFER_ACTIONS = ['submit', 'approve', 'reject', 'cancel', 'dispatch', 'complete'] as const;
export type TransferAction = (typeof TRANSFER_ACTIONS)[number];

export const itemTransferTransitionSchema = z
  .object({
    action: z.enum(TRANSFER_ACTIONS),
    reason: optionalText(500),
  })
  .refine((v) => (v.action === 'reject' || v.action === 'cancel' ? Boolean(v.reason?.trim()) : true), {
    message: 'A reason is required',
    path: ['reason'],
  });

export type ItemTransferTransitionInput = z.input<typeof itemTransferTransitionSchema>;

/* -------------------------------------------------------------------------- */
/* Inventory Adjustments                                                     */
/* -------------------------------------------------------------------------- */

export const ADJUSTMENT_TYPES = [
  'Stock Increase',
  'Stock Decrease',
  'Damage',
  'Loss',
  'Found Stock',
  'Expiry',
  'Theft',
  'Counting Difference',
  'Opening Balance',
  'System Correction',
  'Other'
] as const;

export const ADJUSTMENT_STATUSES = ['draft', 'applied', 'cancelled'] as const;

export const adjustmentItemSchema = z.object({
  item_id: z.string().uuid('Select an item'),
  quantity: z.coerce.number(), // Positive or negative
  reason: optionalText(300)
}).refine(val => val.quantity !== 0, {
  message: "Quantity cannot be zero",
  path: ['quantity']
});

export type AdjustmentItemInput = z.input<typeof adjustmentItemSchema>;

export const adjustmentSchema = z.object({
  store_id: z.string().uuid('Select a store'),
  adjustment_type: z.enum(ADJUSTMENT_TYPES),
  reason: z.string().trim().min(3, 'A reason is required').max(300),
  adjustment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a valid date'),
  notes: optionalText(1000),
  reference_number: optionalText(100),
  items: z.array(adjustmentItemSchema).min(1, 'Add at least one item')
}).refine((v) => {
    const seen = new Set<string>();
    for (const line of v.items) {
      if (seen.has(line.item_id)) return false;
      seen.add(line.item_id);
    }
    return true;
}, {
    message: 'Each item can only appear once in an adjustment.',
    path: ['items'],
});

export type AdjustmentInput = z.input<typeof adjustmentSchema>;

/* -------------------------------------------------------------------------- */
/* Purchase Request                                                          */
/* -------------------------------------------------------------------------- */

export const PURCHASE_REQUEST_STATUSES = ['pending', 'approved', 'rejected'] as const;
export const PURCHASE_REQUEST_STATUS_LABELS: Record<(typeof PURCHASE_REQUEST_STATUSES)[number], string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
};

export const purchaseRequestLineSchema = z.object({
  item_id: z.string().uuid('Select an item'),
  quantity: z.coerce.number().positive('Quantity must be greater than 0'),
});

export type PurchaseRequestLineInput = z.input<typeof purchaseRequestLineSchema>;

export const purchaseRequestSchema = z.object({
  code: z.string().trim().min(1, 'Code is required').max(20),
  store_id: z.string().uuid('Select a store'),
  notes: optionalText(500),
  items: z.array(purchaseRequestLineSchema).min(1, 'Add at least one item'),
});

export type PurchaseRequestInput = z.input<typeof purchaseRequestSchema>;

export const purchaseRequestDecisionSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  decision_notes: optionalText(500),
});

export type PurchaseRequestDecisionInput = z.input<typeof purchaseRequestDecisionSchema>;

/* -------------------------------------------------------------------------- */
/* Vendors, Purchase Orders and GRNs used to be described here against the    */
/* 0076 procurement shape. 0076 retired those tables in favour of 0085's      */
/* purchasing schema, so the schemas — and the actions that used them — are   */
/* gone; purchasing input now lives in @/features/purchases.                  */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* Generate Barcode                                                          */
/*                                                                             */
/* Barcode is an item concept here (inventory_items.barcode, 0070/0080) — this */
/* schema only covers the Quick/Custom typed-value path. Bulk auto-generation  */
/* takes nothing more than an array of item ids, validated inline in the      */
/* action rather than through a form schema.                                  */
/* -------------------------------------------------------------------------- */

/** Letters, digits and hyphens only — a scanner sees anything else as noise. */
export const BARCODE_VALUE_PATTERN = /^[A-Za-z0-9-]+$/;

export const customBarcodeSchema = z.object({
  item_id: z.string().uuid('Select an item'),
  barcode_value: z
    .string()
    .trim()
    .min(3, 'Enter at least 3 characters')
    .max(50)
    .regex(BARCODE_VALUE_PATTERN, 'Use only letters, numbers and hyphens'),
});

export type CustomBarcodeInput = z.input<typeof customBarcodeSchema>;

/* -------------------------------------------------------------------------- */
/* Asset Location                                                             */
/* -------------------------------------------------------------------------- */

export const assetLocationSchema = z.object({
  name: z.string().trim().min(2, 'Name is required').max(100),
  description: optionalText(500),
  status: z.enum(['active', 'inactive']).default('active'),
});

export type AssetLocationInput = z.input<typeof assetLocationSchema>;

/* -------------------------------------------------------------------------- */
/* Inventory Users                                                            */
/* -------------------------------------------------------------------------- */

export const inventoryUserSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  email: z.string().email('Invalid email address').optional().or(z.literal('')),
  phone: z.string().optional().or(z.literal('')),
  password_hash: z.string().optional().or(z.literal('')),
  role: z.string().min(1, 'Role is required'),
  permissions: z.array(z.string()).default([]),
  status: z.enum(['pending', 'active', 'inactive']).default('pending'),
});

export type InventoryUserFormValues = z.input<typeof inventoryUserSchema>;
