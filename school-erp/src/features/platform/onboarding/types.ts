/**
 * Onboarding shapes shared by the console's server queries and its screens.
 * Client-safe — no server-only imports.
 *
 * Mirrors migration 0588. The three records here are a sequence, not a set:
 * an APPLICATION is approved before a PURCHASE ORDER may be raised against it,
 * and a purchase order is approved before a TENANT may exist at all. Every
 * screen in the module is a view of one step of that sequence, so the stage
 * vocabulary lives here and is used by all of them.
 */

export type ApplicationStatus =
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'provisioned'
  | 'withdrawn';

export const APPLICATION_STATUSES: readonly ApplicationStatus[] = [
  'draft',
  'submitted',
  'approved',
  'rejected',
  'provisioned',
  'withdrawn',
] as const;

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  draft: 'Draft',
  submitted: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
  provisioned: 'Live',
  withdrawn: 'Withdrawn',
};

/**
 * The tone each status wears, everywhere it is drawn.
 *
 * `submitted` is deliberately `warning` and not `info`: it is the only status
 * that is waiting on a person, and the queue it forms is the thing an operator
 * opens this module to clear.
 */
export const APPLICATION_STATUS_TONE: Record<
  ApplicationStatus,
  'default' | 'secondary' | 'success' | 'warning' | 'destructive' | 'outline'
> = {
  draft: 'secondary',
  submitted: 'warning',
  approved: 'default',
  rejected: 'destructive',
  provisioned: 'success',
  withdrawn: 'outline',
};

export type PurchaseOrderStatus =
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'closed'
  | 'cancelled';

export const PURCHASE_ORDER_STATUSES: readonly PurchaseOrderStatus[] = [
  'draft',
  'submitted',
  'approved',
  'rejected',
  'closed',
  'cancelled',
] as const;

export const PURCHASE_ORDER_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: 'Draft',
  submitted: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
  closed: 'Closed',
  cancelled: 'Cancelled',
};

export const PURCHASE_ORDER_STATUS_TONE: Record<
  PurchaseOrderStatus,
  'default' | 'secondary' | 'success' | 'warning' | 'destructive' | 'outline'
> = {
  draft: 'secondary',
  submitted: 'warning',
  approved: 'success',
  rejected: 'destructive',
  closed: 'outline',
  cancelled: 'outline',
};

export type BillingCycle = 'monthly' | 'half_yearly' | 'yearly';

export const CYCLE_LABELS: Record<BillingCycle, string> = {
  monthly: 'Monthly',
  half_yearly: 'Half-yearly',
  yearly: 'Yearly',
};

export const CYCLE_MONTHS: Record<BillingCycle, number> = {
  monthly: 1,
  half_yearly: 6,
  yearly: 12,
};

/** How many invoices a year on each cadence — used to size a contract. */
export const CYCLES_PER_YEAR: Record<BillingCycle, number> = {
  monthly: 12,
  half_yearly: 2,
  yearly: 1,
};

export type ApplicationDocumentKind =
  | 'registration_certificate'
  | 'affiliation'
  | 'pan'
  | 'gst'
  | 'address_proof'
  | 'trust_deed'
  | 'agreement'
  | 'other';

export const APPLICATION_DOCUMENT_KINDS: readonly ApplicationDocumentKind[] = [
  'registration_certificate',
  'affiliation',
  'trust_deed',
  'pan',
  'gst',
  'address_proof',
  'agreement',
  'other',
] as const;

export const APPLICATION_DOCUMENT_LABELS: Record<ApplicationDocumentKind, string> = {
  registration_certificate: 'Registration certificate',
  affiliation: 'Board affiliation',
  pan: 'PAN card',
  gst: 'GST certificate',
  address_proof: 'Address proof',
  trust_deed: 'Trust deed',
  agreement: 'Agreement',
  other: 'Other',
};

export type PurchaseOrderDocumentKind =
  | 'signed_po'
  | 'agreement'
  | 'quotation'
  | 'work_order'
  | 'tax_document'
  | 'correspondence'
  | 'other';

export const PURCHASE_ORDER_DOCUMENT_KINDS: readonly PurchaseOrderDocumentKind[] = [
  'signed_po',
  'agreement',
  'quotation',
  'work_order',
  'tax_document',
  'correspondence',
  'other',
] as const;

export const PURCHASE_ORDER_DOCUMENT_LABELS: Record<PurchaseOrderDocumentKind, string> = {
  signed_po: 'Signed purchase order',
  agreement: 'Service agreement',
  quotation: 'Quotation',
  work_order: 'Work order',
  tax_document: 'Tax document',
  correspondence: 'Correspondence',
  other: 'Other',
};

export interface StoredDocument {
  id: string;
  kind: string;
  kindLabel: string;
  label: string;
  storagePath: string;
  mimeType: string | null;
  sizeBytes: number | null;
  uploadedAt: string;
  uploadedByName: string | null;
}

export interface ApplicationRow {
  id: string;
  reference: string | null;
  status: ApplicationStatus;
  schoolName: string;
  proposedCode: string | null;
  board: string | null;
  city: string | null;
  state: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  expectedStudents: number | null;
  planName: string | null;
  documentCount: number;
  /** The live tenant, once the gate has been passed. */
  schoolId: string | null;
  schoolCode: string | null;
  /** The order raised against it, if any — and whether it is approved. */
  purchaseOrderId: string | null;
  purchaseOrderNumber: string | null;
  purchaseOrderStatus: PurchaseOrderStatus | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
  /** What the operator can actually do next, computed once, server-side. */
  nextStep: OnboardingStep;
}

/**
 * The one thing this record is waiting for.
 *
 * Every list and every detail header reads this rather than re-deriving the
 * sequence from four nullable columns, which is how two screens end up
 * disagreeing about whether a school is ready to go live.
 */
export type OnboardingStep =
  | 'complete_details'
  | 'await_application_approval'
  | 'raise_purchase_order'
  | 'await_purchase_order_approval'
  | 'create_tenant'
  | 'live'
  | 'rejected'
  | 'closed';

export const STEP_LABELS: Record<OnboardingStep, string> = {
  complete_details: 'Complete the details and submit',
  await_application_approval: 'Waiting for application approval',
  raise_purchase_order: 'Raise a purchase order',
  await_purchase_order_approval: 'Waiting for purchase order approval',
  create_tenant: 'Create the school code',
  live: 'Live and billing',
  rejected: 'Rejected',
  closed: 'Closed',
};

export interface ApplicationDetail extends ApplicationRow {
  subdomain: string | null;
  boards: string[];
  addressLine1: string | null;
  addressLine2: string | null;
  stateCode: string | null;
  postalCode: string | null;
  country: string;
  principalName: string | null;
  contactDesignation: string | null;
  website: string | null;
  legalName: string | null;
  gstin: string | null;
  pan: string | null;
  billingEmail: string | null;
  expectedStaff: number | null;
  academicYear: string | null;
  planId: string | null;
  notes: string | null;
  reviewNote: string | null;
  submittedByName: string | null;
  reviewedByName: string | null;
  provisionedAt: string | null;
  documents: StoredDocument[];
  purchaseOrders: PurchaseOrderRow[];
}

export interface PurchaseOrderRow {
  id: string;
  poNumber: string | null;
  applicationId: string;
  applicationReference: string | null;
  schoolId: string | null;
  schoolName: string;
  schoolCode: string | null;
  status: PurchaseOrderStatus;
  planName: string | null;
  currency: string;
  ratePerStudent: number;
  minimumStudents: number;
  billingCycle: BillingCycle;
  firstInvoiceOn: string;
  contractStart: string | null;
  contractEnd: string | null;
  paymentTermsDays: number;
  estimatedStudents: number | null;
  estimatedValue: number | null;
  documentCount: number;
  submittedAt: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
  /** Invoices already raised under it — the order's own track record. */
  invoiceCount: number;
  invoicedTotal: number;
}

export interface PurchaseOrderDetail extends PurchaseOrderRow {
  planId: string | null;
  terms: string | null;
  notes: string | null;
  /*
    Who introduced the school, and what they earn for it — 0603. Carried on the
    DETAIL and not on the row: the list screens are about what the SCHOOL pays,
    and the partner's share is a different side of the ledger that belongs with
    the order it was agreed on.
  */
  partnerId: string | null;
  commissionKind: 'percent' | 'per_student' | 'flat' | null;
  commissionValue: number | null;
  commissionPeriods: number | null;
  commissionNote: string | null;
  submittedByName: string | null;
  approvedByName: string | null;
  documents: StoredDocument[];
  /** The live roll today, so the operator can see what the next bill will be. */
  activeStudents: number | null;
}

export interface OnboardingSummary {
  total: number;
  drafts: number;
  awaitingApplicationApproval: number;
  awaitingPurchaseOrderApproval: number;
  readyToProvision: number;
  live: number;
  rejected: number;
  /** Annualised value of every approved order, at today's roll. */
  contractedArr: number;
}

export interface ApplicationFilters {
  q?: string;
  status?: string;
  step?: string;
  sort?: string;
}

/**
 * One cycle's charge at a given roll.
 *
 * The single place the per-student arithmetic is written on the client. The
 * database computes the real figure when it generates an invoice; this is the
 * same sum shown as a preview, and keeping it in one function is what stops the
 * preview and the invoice disagreeing by a rounding rule.
 */
export function cycleCharge(
  ratePerStudent: number,
  minimumStudents: number,
  activeStudents: number,
): { billable: number; amount: number; atMinimum: boolean } {
  const billable = Math.max(activeStudents, minimumStudents, 0);
  return {
    billable,
    amount: Math.round(billable * ratePerStudent * 100) / 100,
    atMinimum: billable > activeStudents,
  };
}

/** What an order is worth over a year, at the roll it is sized against. */
export function annualValue(order: {
  ratePerStudent: number;
  minimumStudents: number;
  billingCycle: BillingCycle;
  estimatedStudents: number | null;
}, activeStudents: number | null): number {
  const roll = activeStudents ?? order.estimatedStudents ?? 0;
  const { amount } = cycleCharge(order.ratePerStudent, order.minimumStudents, roll);
  return amount * CYCLES_PER_YEAR[order.billingCycle];
}
