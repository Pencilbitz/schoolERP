import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');
const optionalText = (max: number) =>
  z.union([z.string().trim().max(max), z.literal('')]).optional().nullable();

/** A payroll month is always the first of it — 0164 normalises this by trigger too. */
export const cycleMonthSchema = z.object({
  month: isoDate,
  note: optionalText(300),
});

export const componentSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, 'At least two characters')
    .max(24)
    .transform((value) => value.toUpperCase())
    .refine((value) => /^[A-Z0-9_]+$/.test(value), 'Letters, numbers and underscores only'),
  name: z.string().trim().min(2, 'Name the component').max(80),
  description: optionalText(300),
  kind: z.enum(['earning', 'deduction']),
  calc: z.enum(['fixed', 'percent_of_basic', 'slab']).default('fixed'),
  value: z.coerce.number().min(0).max(100_000_000).default(0),
  prorate: z.boolean().default(true),
  in_gross: z.boolean().default(true),
  taxable: z.boolean().default(true),
  is_active: z.boolean().default(true),
  sort_order: z.coerce.number().int().min(0).max(9999).default(100),
});

export type ComponentInput = z.input<typeof componentSchema>;

export const payrollSettingsSchema = z.object({
  lop_mode: z.enum(['proportionate', 'percentage']).default('proportionate'),
  lop_percent: z.coerce.number().min(0).max(100).default(100),
  period_basis: z.enum(['calendar', 'working_days']).default('calendar'),
  rounding: z.enum(['none', 'nearest', 'up', 'down']).default('nearest'),
  round_to: z.coerce.number().min(0.01).max(100).default(1),
  pay_day: z.coerce.number().int().min(1).max(28).default(1),
});

export type PayrollSettingsInput = z.input<typeof payrollSettingsSchema>;

export const salaryStructureSchema = z.object({
  staff_id: z.uuid(),
  basic: z.coerce.number().min(0).max(100_000_000),
  effective_from: isoDate,
  note: optionalText(300),
  /**
   * Which components this person gets, with an optional per-person override.
   *
   * A component absent from this list is not on their payslip at all — which is
   * a different statement from an override of zero, and 0163 keeps the two
   * tellable apart on purpose.
   */
  lines: z
    .array(
      z.object({
        component_id: z.uuid(),
        amount: z.union([z.coerce.number().min(0), z.null()]).optional(),
        percent: z.union([z.coerce.number().min(0).max(1000), z.null()]).optional(),
      }),
    )
    .default([]),
});

export type SalaryStructureInput = z.input<typeof salaryStructureSchema>;

export const manualLineSchema = z.object({
  item_id: z.uuid(),
  component_id: z.uuid(),
  amount: z.coerce.number().min(0).max(100_000_000),
});

export const waiveLopSchema = z.object({
  item_id: z.uuid(),
  days: z.coerce.number().min(0).max(31),
});

/* -------------------------------------------------------------------------- */
/* Display                                                                    */
/* -------------------------------------------------------------------------- */

export const CALC_LABELS: Record<string, string> = {
  fixed: 'Fixed amount',
  percent_of_basic: '% of basic',
  slab: 'Slab table',
};

export const CYCLE_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  locked: 'Locked',
  paid: 'Paid',
};

/** `2026-09-01` → `September 2026`. */
export function monthLabel(month: string): string {
  const [year, m] = month.split('-');
  const names = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  return `${names[Number(m) - 1] ?? m} ${year}`;
}

/** The first of the current month, as the cycle form's default. */
export function currentMonthStart(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/* -------------------------------------------------------------------------- */
/* Loans and advances (0165)                                                  */
/* -------------------------------------------------------------------------- */

export const grantLoanSchema = z
  .object({
    staff_id: z.uuid(),
    kind: z.enum(['loan', 'advance']).default('loan'),
    principal: z.coerce.number().min(1, 'The amount must be more than zero').max(100_000_000),
    instalment: z.coerce.number().min(1, 'The instalment must be more than zero').max(100_000_000),
    start_month: isoDate,
    reason: optionalText(300),
  })
  .refine((values) => values.instalment <= values.principal, {
    message: 'The instalment cannot be more than the whole amount.',
    path: ['instalment'],
  });

export type GrantLoanInput = z.input<typeof grantLoanSchema>;

/* -------------------------------------------------------------------------- */
/* Encashment and settlement (0167)                                           */
/* -------------------------------------------------------------------------- */

export const encashLeaveSchema = z.object({
  staff_id: z.uuid(),
  leave_type_id: z.uuid(),
  days: z.coerce.number().min(0.5, 'Encash at least half a day').max(400),
  leave_year: z.coerce.number().int().min(2000).max(2200).optional(),
  note: optionalText(300),
});

export type EncashLeaveInput = z.input<typeof encashLeaveSchema>;

export const SETTLEMENT_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  approved: 'Approved',
  paid: 'Paid',
};

export const SETTLEMENT_SOURCE_LABELS: Record<string, string> = {
  computed: 'Computed',
  salary: 'Unpaid salary',
  leave_encashment: 'Leave encashment',
  gratuity: 'Gratuity',
  loan: 'Loan recovery',
  manual: 'Added by hand',
};
