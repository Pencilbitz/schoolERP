/**
 * Platform settings shapes, shared by the console's server queries and its
 * client screens. Client-safe — no server-only imports.
 *
 * Mirrors `billing_settings` (0582, extended by 0620) and
 * `platform_service_rates` (0620).
 */

import type { PlatformServiceKind, PlatformServiceMetric } from '@/types/database';

export type { PlatformServiceKind, PlatformServiceMetric };

export const SERVICE_KIND_LABELS: Record<PlatformServiceKind, string> = {
  subscription: 'Per student',
  usage: 'Metered',
  fixed: 'One-off',
};

/** What each kind actually means on an invoice, in a sentence an operator reads. */
export const SERVICE_KIND_HINTS: Record<PlatformServiceKind, string> = {
  subscription:
    'Priced on each order as a rate per student and billed in advance. The rate here is ignored; only the tax rate and SAC are used.',
  usage:
    'Counted from what the school actually sent, for the period that has closed, and billed on the next invoice.',
  fixed: 'Charged once, on the first invoice of the order.',
};

export const SERVICE_METRIC_LABELS: Record<PlatformServiceMetric, string> = {
  sms: 'SMS credits used',
  whatsapp: 'WhatsApp sent',
  email: 'Email sent',
  push: 'Push delivered',
  storage_gb: 'Storage occupied',
};

/**
 * Meters of channels the product no longer offers. A service counting one of
 * these keeps its row and its label, so old orders and invoices still read,
 * but it is never sold again or switched back on.
 */
export const WITHDRAWN_METRICS: readonly PlatformServiceMetric[] = ['sms', 'whatsapp'];

export function isWithdrawnMetric(metric: PlatformServiceMetric | null | undefined): boolean {
  return metric != null && WITHDRAWN_METRICS.includes(metric);
}

/**
 * The 36 GST state codes, in code order.
 *
 * Needed as a list rather than a free text box because this single value
 * decides CGST+SGST versus IGST on every invoice the platform raises, and it
 * was NULL for the whole life of the product — which silently taxed every
 * invoice as inter-state. A two-digit box that nobody can tell is wrong is how
 * that happened; a named list makes the mistake visible.
 */
export const GST_STATE_CODES: readonly { code: string; name: string }[] = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra & Nagar Haveli and Daman & Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman & Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
] as const;

export function stateNameForCode(code: string | null): string | null {
  if (!code) return null;
  return GST_STATE_CODES.find((s) => s.code === code)?.name ?? null;
}

/**
 * The seller, the tax rules and the payment details, as one screen's worth.
 *
 * `BillingSeller` in `billing/types.ts` is the narrow read the invoice document
 * takes; this is the editable whole. Both come off the same row.
 */
export interface PlatformSettings {
  /* Identity */
  sellerLegalName: string;
  sellerGstin: string | null;
  sellerPan: string | null;
  sellerAddressLine1: string | null;
  sellerAddressLine2: string | null;
  sellerCity: string | null;
  sellerState: string | null;
  sellerPostalCode: string | null;
  sellerEmail: string | null;
  sellerPhone: string | null;
  sellerWebsite: string | null;

  /* Tax */
  gstEnabled: boolean;
  /** The fallback rate, used only where a service names none. */
  gstRate: number;
  /** The state the platform supplies FROM. Decides CGST+SGST versus IGST. */
  homeStateCode: string | null;
  hsnSac: string;

  /* Documents and money */
  currency: string;
  invoicePrefix: string;
  paymentTermsDays: number;
  autoIssue: boolean;
  meterUsage: boolean;

  /* How it gets paid — and what the invoice QR encodes */
  upiVpa: string | null;
  upiPayeeName: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  bankBranch: string | null;

  invoiceTerms: string | null;
  invoiceNotes: string | null;

  updatedAt: string | null;
}

/** A row of the platform's rate card. */
export interface ServiceRate {
  id: string;
  code: string;
  name: string;
  description: string | null;
  kind: PlatformServiceKind;
  usageMetric: PlatformServiceMetric | null;
  unitLabel: string;
  defaultRate: number;
  includedFree: number;
  /** Null means "fall back to the platform rate". */
  gstRate: number | null;
  hsnSac: string | null;
  isActive: boolean;
  billByDefault: boolean;
  sortOrder: number;
  /** How many purchase orders currently buy this service. */
  orderCount: number;
}

/** A service as one purchase order bought it. */
export interface OrderService {
  id: string;
  serviceCode: string;
  name: string;
  kind: PlatformServiceKind;
  usageMetric: PlatformServiceMetric | null;
  unitLabel: string;
  rate: number;
  includedFree: number;
  /** Resolved: the order's override, else the catalogue, else the platform. */
  gstRate: number;
  hsnSac: string | null;
  notes: string | null;
  /** True when it was added after the order was approved. */
  isAddendum: boolean;
  agreedAt: string;
}

/** What one school sent in a window, as the generator would meter it. */
export interface ServiceUsage {
  metric: PlatformServiceMetric;
  quantity: number;
}

/**
 * Whether the tax settings can actually produce a correct invoice.
 *
 * Shown on the settings screen as a checklist rather than left for an
 * accountant to discover. The home-state item is the one that matters: without
 * it `generate_po_invoices` cannot ever conclude "intra-state", so every
 * invoice is IGST regardless of where the school is.
 */
export interface TaxReadiness {
  ok: boolean;
  problems: string[];
}

export function taxReadiness(settings: PlatformSettings): TaxReadiness {
  const problems: string[] = [];
  if (!settings.gstEnabled) return { ok: true, problems: [] };

  if (!settings.homeStateCode) {
    problems.push(
      'No home state is set, so every invoice is taxed IGST even for a school in your own state.',
    );
  }
  if (!settings.sellerGstin) {
    problems.push('No GSTIN, so the invoices carry no supplier registration number.');
  }
  if (settings.sellerGstin && settings.homeStateCode
      && !settings.sellerGstin.startsWith(settings.homeStateCode)) {
    problems.push(
      `The GSTIN begins ${settings.sellerGstin.slice(0, 2)} but the home state is ${settings.homeStateCode} — one of the two is wrong.`,
    );
  }
  if (!settings.gstRate || settings.gstRate <= 0) {
    problems.push('The fallback GST rate is zero, so a service that names no rate is taxed nothing.');
  }
  return { ok: problems.length === 0, problems };
}
