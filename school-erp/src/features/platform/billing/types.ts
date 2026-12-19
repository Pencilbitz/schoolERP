/**
 * Billing shapes shared by the console's server queries and its client screens.
 * Client-safe — no server-only imports.
 *
 * Mirrors migration 0582. The money is already computed in the database (the
 * invoice is immutable once issued), so these types describe it, they do not
 * re-derive it.
 */

/**
 * ── Two pre-issue states, added by 0588 ───────────────────────────────────
 * An invoice built from a headcount is a claim about a fact — "247 students
 * were active on 1 November" — and somebody approves that claim before the
 * school is asked for money. So generation lands in `pending_approval`: no
 * number, no issue date, and invisible to the tenant (RLS hides both states).
 * `rejected` is the same thing refused, with a reason, which frees the service
 * period so a corrected run can cut it again.
 *
 * Neither is a kind of `draft`. A draft is something a person started; these
 * two are states of a document the system produced, and a screen that folds
 * them into "draft" cannot show the queue that has to be cleared.
 */
export type InvoiceStatus =
  | 'draft'
  | 'pending_approval'
  | 'rejected'
  | 'open'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'void'
  | 'written_off';

export const INVOICE_STATUSES: readonly InvoiceStatus[] = [
  'draft',
  'pending_approval',
  'rejected',
  'open',
  'partially_paid',
  'paid',
  'overdue',
  'void',
  'written_off',
] as const;

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  pending_approval: 'Awaiting approval',
  rejected: 'Withdrawn',
  open: 'Open',
  partially_paid: 'Partially paid',
  paid: 'Paid',
  overdue: 'Overdue',
  void: 'Void',
  written_off: 'Written off',
};

/** Before this line an invoice is not a document the school has ever seen. */
export const PRE_ISSUE_STATUSES: readonly InvoiceStatus[] = [
  'draft',
  'pending_approval',
  'rejected',
] as const;

export function isPreIssue(status: InvoiceStatus): boolean {
  return (PRE_ISSUE_STATUSES as readonly string[]).includes(status);
}

export type InvoiceKind =
  | 'subscription'
  | 'proration'
  | 'addon'
  | 'setup'
  | 'overage'
  | 'manual'
  | 'adjustment';

export type BillingCycle = 'monthly' | 'half_yearly' | 'yearly';

export const BILLING_CYCLE_LABELS: Record<BillingCycle, string> = {
  monthly: 'Monthly',
  half_yearly: 'Half-yearly',
  yearly: 'Yearly',
};

/** Whole months in one billing period of each cadence. */
export const CYCLE_MONTHS: Record<BillingCycle, number> = {
  monthly: 1,
  half_yearly: 6,
  yearly: 12,
};

export type PaymentMethod =
  | 'card'
  | 'netbanking'
  | 'upi'
  | 'wallet'
  | 'neft'
  | 'rtgs'
  | 'imps'
  | 'cheque'
  | 'cash'
  | 'credit_balance'
  | 'other';

export const PAYMENT_METHODS: readonly PaymentMethod[] = [
  'upi',
  'netbanking',
  'card',
  'neft',
  'rtgs',
  'imps',
  'cheque',
  'cash',
  'wallet',
  'credit_balance',
  'other',
] as const;

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  card: 'Card',
  netbanking: 'Net banking',
  upi: 'UPI',
  wallet: 'Wallet',
  neft: 'NEFT',
  rtgs: 'RTGS',
  imps: 'IMPS',
  cheque: 'Cheque',
  cash: 'Cash',
  credit_balance: 'Credit balance',
  other: 'Other',
};

export interface InvoiceLine {
  id: string;
  lineNo: number;
  description: string;
  detail: string | null;
  hsnSac: string | null;
  quantity: number;
  unitPrice: number;
  discount: number;
  amount: number;
  taxComponents: { name: string; rate: number; amount: number }[];
  taxAmount: number;
}

export interface InvoicePayment {
  id: string;
  number: string | null;
  amount: number;
  method: PaymentMethod;
  status: string;
  reference: string | null;
  gateway: string | null;
  receivedAt: string;
}

export interface InvoiceRow {
  id: string;
  number: string | null;
  schoolId: string | null;
  schoolName: string;
  schoolCode: string | null;
  kind: InvoiceKind;
  status: InvoiceStatus;
  cycle: BillingCycle | null;
  currency: string;
  subtotal: number;
  taxTotal: number;
  total: number;
  amountPaid: number;
  balance: number;
  periodStart: string | null;
  periodEnd: string | null;
  /** Written by the generator but not previously surfaced; printed since 0620. */
  discountTotal: number;
  /**
   * The CLOSED period the usage lines charge for — one cycle behind
   * `periodStart`. Subscription is billed in advance and usage in arrears
   * (0620 §7), so an invoice dated December charges November's messages, and
   * the document has to say so or the line reads as an error.
   */
  usagePeriodStart: string | null;
  usagePeriodEnd: string | null;
  issuedAt: string | null;
  dueDate: string | null;
  paidAt: string | null;
  createdAt: string;
  /** Negative once past; null when there is no due date. */
  daysToDue: number | null;

  /* --- 0588: the order it came from, and the roll it was sized on --- */
  purchaseOrderId: string | null;
  poNumber: string | null;
  /** Students active on `countedOn`. Stamped at generation, never recomputed. */
  studentCount: number | null;
  /** What was charged for: `max(studentCount, the order's minimum)`. */
  billableStudents: number | null;
  ratePerStudent: number | null;
  countedOn: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
  rejectionReason: string | null;
}

export interface InvoiceDetail extends InvoiceRow {
  placeOfSupply: string | null;
  taxKind: string | null;
  voidReason: string | null;
  writeOffReason: string | null;
  notes: string | null;
  account: {
    id: string;
    legalName: string;
    gstin: string | null;
    stateCode: string | null;
    billingEmail: string | null;
    paymentTermsDays: number;
    /* --- 0620: so the invoice carries the buyer's address, not just a name --- */
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    postalCode: string | null;
  } | null;
  lines: InvoiceLine[];
  payments: InvoicePayment[];
  credits: CreditNoteRow[];
}

/**
 * `billing_settings` row → `BillingSeller`.
 *
 * One function, because there were two: the console's `getBillingSeller` and
 * the tenant module's own `toSeller` built the same object from the same row in
 * two files, and 0620 added fifteen columns — so the invoice a school
 * downloaded from its own settings screen would have carried a blank bank block
 * and no QR while the console's copy carried both. Every field is optional on
 * the way in so either caller may pass a narrow select, and the row shape is a
 * structural type rather than `BillingSettingsRow` so this module stays
 * client-safe.
 */
export function sellerFromSettings(
  settings: {
    seller_legal_name?: string | null;
    seller_gstin?: string | null;
    seller_pan?: string | null;
    home_state_code?: string | null;
    hsn_sac?: string | null;
    currency?: string | null;
    seller_address_line1?: string | null;
    seller_address_line2?: string | null;
    seller_city?: string | null;
    seller_state?: string | null;
    seller_postal_code?: string | null;
    seller_email?: string | null;
    seller_phone?: string | null;
    seller_website?: string | null;
    upi_vpa?: string | null;
    upi_payee_name?: string | null;
    bank_name?: string | null;
    bank_account_name?: string | null;
    bank_account_number?: string | null;
    bank_ifsc?: string | null;
    bank_branch?: string | null;
    invoice_terms?: string | null;
    invoice_notes?: string | null;
  } | null,
): BillingSeller {
  return {
    legalName: settings?.seller_legal_name ?? 'VisionBitz',
    gstin: settings?.seller_gstin ?? null,
    pan: settings?.seller_pan ?? null,
    homeStateCode: settings?.home_state_code ?? null,
    hsnSac: settings?.hsn_sac ?? '998314',
    currency: settings?.currency ?? 'INR',
    addressLine1: settings?.seller_address_line1 ?? null,
    addressLine2: settings?.seller_address_line2 ?? null,
    city: settings?.seller_city ?? null,
    state: settings?.seller_state ?? null,
    postalCode: settings?.seller_postal_code ?? null,
    email: settings?.seller_email ?? null,
    phone: settings?.seller_phone ?? null,
    website: settings?.seller_website ?? null,
    upiVpa: settings?.upi_vpa ?? null,
    upiPayeeName: settings?.upi_payee_name ?? null,
    bankName: settings?.bank_name ?? null,
    bankAccountName: settings?.bank_account_name ?? null,
    bankAccountNumber: settings?.bank_account_number ?? null,
    bankIfsc: settings?.bank_ifsc ?? null,
    bankBranch: settings?.bank_branch ?? null,
    invoiceTerms: settings?.invoice_terms ?? null,
    invoiceNotes: settings?.invoice_notes ?? null,
  };
}

export interface BillingSummary {
  issued: number;
  collected: number;
  outstanding: number;
  overdue: number;
  overdueCount: number;
  draftCount: number;
  openCount: number;
  paidCount: number;
  /** The approval queue — invoices generated and not yet issued. */
  pendingCount: number;
  pendingTotal: number;
}

export interface BillingFilters {
  q?: string;
  status?: string;
  cycle?: string;
  window?: string;
  sort?: string;
}

/** Whole days from today to `date`; negative once it is in the past. */
export function daysUntil(date: string | null | undefined, now = new Date()): number | null {
  if (!date) return null;
  const target = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(target.getTime())) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((target.getTime() - today) / 86_400_000);
}

/** "in 12 days" · "today" · "9 days ago" — the same phrasing the rest of the console uses. */
export function describeDays(days: number | null): string {
  if (days === null) return '—';
  if (days === 0) return 'today';
  if (days > 0) return `in ${days} day${days === 1 ? '' : 's'}`;
  const overdue = Math.abs(days);
  return `${overdue} day${overdue === 1 ? '' : 's'} ago`;
}


/* -------------------------------------------------------------------------- */
/* Credit notes                                                                */
/* -------------------------------------------------------------------------- */

export type CreditNoteStatus = 'draft' | 'issued' | 'applied' | 'void';

export type CreditNoteReason =
  | 'service_credit'
  | 'downgrade'
  | 'duplicate_charge'
  | 'billing_error'
  | 'goodwill'
  | 'cancellation'
  | 'tax_correction'
  | 'price_correction'
  | 'other';

export const CREDIT_NOTE_REASONS: readonly CreditNoteReason[] = [
  'billing_error',
  'duplicate_charge',
  'cancellation',
  'downgrade',
  'price_correction',
  'tax_correction',
  'service_credit',
  'goodwill',
  'other',
] as const;

export const CREDIT_NOTE_REASON_LABELS: Record<CreditNoteReason, string> = {
  service_credit: 'Service credit',
  downgrade: 'Downgrade',
  duplicate_charge: 'Duplicate charge',
  billing_error: 'Billing error',
  goodwill: 'Goodwill',
  cancellation: 'Cancellation',
  tax_correction: 'Tax correction',
  price_correction: 'Price correction',
  other: 'Other',
};

/** A credit note as it appears in a list or on the invoice it corrects. */
export interface CreditNoteRow {
  id: string;
  number: string | null;
  schoolId: string | null;
  schoolName: string;
  schoolCode: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  reasonCode: CreditNoteReason;
  reason: string | null;
  currency: string;
  subtotal: number;
  taxTotal: number;
  total: number;
  status: CreditNoteStatus;
  issuedAt: string | null;
  createdAt: string;
}

export interface CreditNoteSummary {
  issued: number;
  total: number;
  thisMonth: number;
}

/* -------------------------------------------------------------------------- */
/* Dunning                                                                     */
/* -------------------------------------------------------------------------- */

/** A real chase that happened. `due` is synthetic — overdue, not yet chased. */
export type DunningStage =
  | 'reminder'
  | 'retry_1'
  | 'retry_2'
  | 'final_notice'
  | 'suspended'
  | 'written_off';

/** The board's columns, in escalation order; `due` leads, then the real stages. */
export type DunningColumn = 'due' | DunningStage;

export const DUNNING_COLUMNS: readonly DunningColumn[] = [
  'due',
  'reminder',
  'retry_1',
  'retry_2',
  'final_notice',
  'suspended',
  'written_off',
] as const;

export const DUNNING_STAGE_LABELS: Record<DunningColumn, string> = {
  due: 'Not chased yet',
  reminder: 'Reminder sent',
  retry_1: 'Chased again',
  retry_2: 'Chased a third time',
  final_notice: 'Final notice sent',
  suspended: 'Suspended',
  written_off: 'Written off',
};

/** The stages an operator can log from a card — `due` is never a chase. */
export const DUNNING_STAGES: readonly DunningStage[] = [
  'reminder',
  'retry_1',
  'retry_2',
  'final_notice',
  'suspended',
  'written_off',
] as const;

/** Every channel a logged chase can carry; older records may name any of them. */
export type DunningChannel = 'email' | 'whatsapp' | 'sms' | 'call';

/** The channels a new chase may be logged on. */
export const DUNNING_CHANNELS: readonly DunningChannel[] = ['email', 'call'] as const;

export const DUNNING_CHANNEL_LABELS: Record<DunningChannel, string> = {
  email: 'Email',
  whatsapp: 'WhatsApp',
  sms: 'SMS',
  call: 'Phone call',
};

/** One overdue invoice as a card on the board. */
export interface DunningCard {
  invoiceId: string;
  number: string | null;
  schoolId: string | null;
  schoolName: string;
  schoolCode: string | null;
  balance: number;
  dueDate: string | null;
  daysOverdue: number;
  column: DunningColumn;
  attempts: number;
  lastStage: DunningStage | null;
  lastContactAt: string | null;
  lastChannel: DunningChannel | null;
}

export interface DunningSummary {
  overdue: number;
  amount: number;
  notChased: number;
  suspended: number;
}

/* -------------------------------------------------------------------------- */
/* Seller (platform billing identity, from billing_settings)                  */
/* -------------------------------------------------------------------------- */

/**
 * The seller, as the invoice document needs it.
 *
 * Widened by 0620 from the five fields the old one-line invoice printed. The
 * address block is what makes it a document a school's accounts department can
 * file; the UPI and bank block is what makes the QR code scannable-to-pay
 * rather than decorative.
 */
export interface BillingSeller {
  legalName: string;
  gstin: string | null;
  pan: string | null;
  homeStateCode: string | null;
  hsnSac: string;
  currency: string;

  /* --- 0620: the address, so the invoice says where it came from --- */
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;

  /* --- 0620: how to pay it --- */
  upiVpa: string | null;
  upiPayeeName: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  bankBranch: string | null;

  invoiceTerms: string | null;
  invoiceNotes: string | null;
}
