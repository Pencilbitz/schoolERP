/**
 * Channel partners, and the share of a school's bill they are owed.
 *
 * The vocabulary, in one place, because four screens and a migration have to
 * agree on what "payable" means:
 *
 *   accrued   an invoice went out, so the partner has earned this. Not yet on
 *             a payout, and not yet promised to anybody.
 *   payable   gathered onto a draft payout for a month.
 *   paid      the payout was paid. The row is frozen (0603's guard).
 *   cancelled the invoice behind it was voided or written off.
 *
 * Shapes mirror `platform_partners`, `platform_partner_commissions` and
 * `platform_partner_payouts` from migration 0603.
 */

export type PartnerStatus = 'active' | 'paused' | 'ended';
export type PartnerKind = 'individual' | 'firm';
export type CommissionKind = 'percent' | 'per_student' | 'flat';
export type CommissionStatus = 'accrued' | 'payable' | 'paid' | 'cancelled';
export type PayoutStatus = 'draft' | 'approved' | 'paid' | 'cancelled';
export type PayoutMethod = 'bank_transfer' | 'upi' | 'cheque' | 'cash' | 'adjustment';

export const PARTNER_STATUS_LABELS: Record<PartnerStatus, string> = {
  active: 'Working with us',
  paused: 'Paused',
  ended: 'Finished',
};

export const PARTNER_KIND_LABELS: Record<PartnerKind, string> = {
  individual: 'A person',
  firm: 'A company',
};

export const COMMISSION_KIND_LABELS: Record<CommissionKind, string> = {
  percent: 'Share of the bill',
  per_student: 'An amount per student',
  flat: 'A fixed amount each time',
};

/** How the deal reads on a screen, once it has real numbers in it. */
export function describeCommission(kind: CommissionKind | null, value: number | null): string {
  if (!kind || value === null || value === undefined) return 'No share agreed';
  if (kind === 'percent') return `${value}% of each bill`;
  if (kind === 'per_student') return `₹${value} per student`;
  return `₹${value} each time`;
}

export const COMMISSION_STATUS_LABELS: Record<CommissionStatus, string> = {
  accrued: 'Earned',
  payable: 'On a payout',
  paid: 'Paid',
  cancelled: 'Cancelled',
};

export const PAYOUT_STATUS_LABELS: Record<PayoutStatus, string> = {
  draft: 'Being prepared',
  approved: 'Approved to pay',
  paid: 'Paid',
  cancelled: 'Cancelled',
};

export const PAYOUT_METHOD_LABELS: Record<PayoutMethod, string> = {
  bank_transfer: 'Bank transfer',
  upi: 'UPI',
  cheque: 'Cheque',
  cash: 'Cash',
  adjustment: 'Adjusted against something else',
};

export interface PartnerRow {
  id: string;
  code: string;
  name: string;
  kind: PartnerKind;
  status: PartnerStatus;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  pan: string | null;
  gstin: string | null;
  tdsPercent: number;
  defaultCommissionKind: CommissionKind;
  defaultCommissionValue: number;
  signedOn: string | null;
  createdAt: string;

  /** Folded in from the orders and the earnings, so a row answers on its own. */
  schoolCount: number;
  liveSchoolCount: number;
  earnedTotal: number;
  paidTotal: number;
  owedTotal: number;
  /** What the schools they brought are worth to us each month. */
  schoolsMonthly: number;
  lastEarnedOn: string | null;
}

export interface PartnerSchoolRow {
  purchaseOrderId: string;
  poNumber: string | null;
  schoolId: string | null;
  schoolName: string;
  schoolCode: string | null;
  poStatus: string;
  ratePerStudent: number;
  billingCycle: string;
  commissionKind: CommissionKind | null;
  commissionValue: number | null;
  commissionPeriods: number | null;
  firstInvoiceOn: string | null;
  contractEnd: string | null;
  students: number | null;
  earnedTotal: number;
  owedTotal: number;
}

export interface CommissionRow {
  id: string;
  partnerId: string;
  partnerName: string;
  partnerCode: string;
  schoolId: string | null;
  schoolName: string;
  schoolCode: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  payoutId: string | null;
  payoutReference: string | null;
  periodStart: string;
  periodEnd: string | null;
  basisKind: CommissionKind;
  basisValue: number;
  students: number | null;
  invoiceSubtotal: number;
  invoiceTotal: number;
  amount: number;
  status: CommissionStatus;
  holdReason: string | null;
}

export interface PayoutRow {
  id: string;
  reference: string | null;
  partnerId: string;
  partnerName: string;
  partnerCode: string;
  periodStart: string;
  periodEnd: string;
  status: PayoutStatus;
  grossAmount: number;
  tdsAmount: number;
  netAmount: number;
  lineCount: number;
  paidOn: string | null;
  paidMethod: PayoutMethod | null;
  paidReference: string | null;
  note: string | null;
  createdAt: string;
}

export interface PartnerSummary {
  partners: number;
  active: number;
  schools: number;
  /** Earned, never cancelled — the whole life of the programme. */
  earnedTotal: number;
  paidTotal: number;
  owedTotal: number;
  /** This calendar month's earnings, which is what the next payout will carry. */
  thisMonth: number;
  payoutsAwaitingApproval: number;
  payoutsApprovedUnpaid: number;
}

/** The month a payout settles, written the way the screens say it. */
export function monthLabel(iso: string): string {
  const date = new Date(`${iso}T00:00:00`);
  return date.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
}

/** First day of the month `iso` falls in, as a local date string. */
export function monthStart(iso: string): string {
  const date = new Date(`${iso}T00:00:00`);
  // Local fields, never toISOString(): IST shifts the 1st back a day.
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
}
