import 'server-only';

import { cache } from 'react';

import { getSession } from '@/lib/auth/session';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import {
  daysUntil,
  type BillingCycle,
  sellerFromSettings,
  type BillingSeller,
  type InvoiceDetail,
  type InvoiceKind,
  type InvoiceLine,
  type InvoicePayment,
  type InvoiceStatus,
  type PaymentMethod,
} from '@/features/platform/billing/types';

/**
 * The school's own view of what it has been billed.
 *
 * ── Read through the TENANT client, deliberately ──────────────────────────
 * Not `createAdminClient`. The console's queries use the service key because
 * an operator legitimately reads every school's ledger; here the reader is the
 * school, and the right answer to "which invoices are mine" is the one RLS
 * gives. That also means the two pre-issue states introduced by 0588 —
 * `pending_approval` and `rejected` — are filtered out by the database rather
 * than by a `.neq()` in this file that somebody could later forget: an invoice
 * nobody has approved is not a bill, and the school must not see it, let alone
 * be able to pay it.
 *
 * The one exception is the SELLER's details (our own legal name and GSTIN),
 * which are platform configuration rather than tenant data and live in a table
 * no tenant has a policy on. That one read uses the admin client.
 */

export interface SchoolInvoiceLedger {
  invoices: InvoiceDetail[];
  seller: BillingSeller;
  /** Everything issued, ever — the denominator a school checks against. */
  billedTotal: number;
  paidTotal: number;
  /** What is still owed across every open invoice. */
  outstandingTotal: number;
  /** The part of that which is past its due date. */
  overdueTotal: number;
  overdueCount: number;
  nextDue: { number: string | null; dueDate: string | null; balance: number } | null;
}

const EMPTY: SchoolInvoiceLedger = {
  invoices: [],
  // Built by the same mapper the real path uses, from nothing — so the
  // fallback can never drift from the shape it is standing in for.
  seller: sellerFromSettings(null),
  billedTotal: 0,
  paidTotal: 0,
  outstandingTotal: 0,
  overdueTotal: 0,
  overdueCount: 0,
  nextDue: null,
};

export const getSchoolInvoiceLedger = cache(async (): Promise<SchoolInvoiceLedger> => {
  const session = await getSession();
  if (!session?.schoolId) return EMPTY;

  const supabase = await createClient();
  const admin = createAdminClient();

  const [{ data: invoices }, { data: account }, { data: settings }] = await Promise.all([
    supabase
      .from('billing_invoices')
      .select('*')
      .eq('school_id', session.schoolId)
      .order('period_start', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false }),
    supabase
      .from('billing_accounts')
      .select(
        'id, legal_name, gstin, state_code, billing_email, payment_terms_days, address_line1, address_line2, city, postal_code',
      )
      .eq('school_id', session.schoolId)
      .maybeSingle(),
    admin
      .from('billing_settings')
      .select('seller_legal_name, seller_gstin, seller_pan, home_state_code, hsn_sac, currency')
      .maybeSingle(),
  ]);

  const rows = invoices ?? [];
  if (rows.length === 0) {
    return { ...EMPTY, seller: sellerFromSettings(settings) };
  }

  const ids = rows.map((row) => row.id);
  const [{ data: lines }, { data: payments }] = await Promise.all([
    supabase.from('billing_invoice_lines').select('*').in('invoice_id', ids).order('line_no'),
    supabase
      .from('billing_payments')
      .select('id, number, invoice_id, amount, method, status, reference, gateway, received_at')
      .in('invoice_id', ids)
      .order('received_at', { ascending: false }),
  ]);

  const linesByInvoice = new Map<string, InvoiceLine[]>();
  for (const line of lines ?? []) {
    const list = linesByInvoice.get(line.invoice_id) ?? [];
    list.push({
      id: line.id,
      lineNo: line.line_no,
      description: line.description,
      detail: line.detail ?? null,
      hsnSac: line.hsn_sac ?? null,
      quantity: Number(line.quantity ?? 1),
      unitPrice: Number(line.unit_price ?? 0),
      discount: Number(line.discount ?? 0),
      amount: Number(line.amount ?? 0),
      taxComponents: Array.isArray(line.tax_components)
        ? (line.tax_components as InvoiceLine['taxComponents'])
        : [],
      taxAmount: Number(line.tax_amount ?? 0),
    });
    linesByInvoice.set(line.invoice_id, list);
  }

  const paymentsByInvoice = new Map<string, InvoicePayment[]>();
  for (const payment of payments ?? []) {
    if (!payment.invoice_id) continue;
    const list = paymentsByInvoice.get(payment.invoice_id) ?? [];
    list.push({
      id: payment.id,
      number: payment.number ?? null,
      amount: Number(payment.amount ?? 0),
      method: payment.method as PaymentMethod,
      status: payment.status,
      reference: payment.reference ?? null,
      gateway: payment.gateway ?? null,
      receivedAt: payment.received_at,
    });
    paymentsByInvoice.set(payment.invoice_id, list);
  }

  const detail: InvoiceDetail[] = rows.map((inv) => ({
    id: inv.id,
    number: inv.number ?? null,
    schoolId: inv.school_id ?? null,
    schoolName: session.school?.name ?? account?.legal_name ?? 'This school',
    schoolCode: session.school?.code ?? null,
    kind: inv.kind as InvoiceKind,
    status: inv.status as InvoiceStatus,
    cycle: (inv.cycle as BillingCycle | null) ?? null,
    currency: inv.currency ?? 'INR',
    subtotal: Number(inv.subtotal ?? 0),
    taxTotal: Number(inv.tax_total ?? 0),
    total: Number(inv.total ?? 0),
    amountPaid: Number(inv.amount_paid ?? 0),
    balance: Number(inv.balance ?? 0),
    periodStart: inv.period_start ?? null,
    periodEnd: inv.period_end ?? null,
    discountTotal: Number(inv.discount_total ?? 0),
    usagePeriodStart: inv.usage_period_start ?? null,
    usagePeriodEnd: inv.usage_period_end ?? null,
    issuedAt: inv.issued_at ?? null,
    dueDate: inv.due_date ?? null,
    paidAt: inv.paid_at ?? null,
    createdAt: inv.created_at,
    daysToDue: daysUntil(inv.due_date),

    purchaseOrderId: inv.purchase_order_id ?? null,
    poNumber: null,
    studentCount: inv.student_count ?? null,
    billableStudents: inv.billable_students ?? null,
    ratePerStudent: inv.rate_per_student === null ? null : Number(inv.rate_per_student),
    countedOn: inv.counted_on ?? null,
    approvedAt: inv.approved_at ?? null,
    approvedByName: null,
    rejectionReason: null,

    placeOfSupply: inv.place_of_supply ?? null,
    taxKind: inv.tax_kind ?? null,
    voidReason: inv.void_reason ?? null,
    writeOffReason: inv.write_off_reason ?? null,
    notes: inv.notes ?? null,
    account: account
      ? {
          id: account.id,
          legalName: account.legal_name,
          gstin: account.gstin ?? null,
          stateCode: account.state_code ?? null,
          billingEmail: account.billing_email ?? null,
          paymentTermsDays: account.payment_terms_days ?? 15,
          addressLine1: account.address_line1 ?? null,
          addressLine2: account.address_line2 ?? null,
          city: account.city ?? null,
          postalCode: account.postal_code ?? null,
        }
      : null,
    lines: linesByInvoice.get(inv.id) ?? [],
    payments: paymentsByInvoice.get(inv.id) ?? [],
    credits: [],
  }));

  // A void or written-off invoice is not money the school owes or paid, so it
  // is excluded from every total — but it stays in the LIST, because an invoice
  // that silently disappears is the thing a bursar rings about.
  const counted = detail.filter((inv) => inv.status !== 'void' && inv.status !== 'written_off');
  const unpaid = counted.filter((inv) => inv.balance > 0);
  const overdue = unpaid.filter((inv) => (inv.daysToDue ?? 1) < 0);

  const next = [...unpaid].sort((a, b) =>
    (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'),
  )[0];

  return {
    invoices: detail,
    seller: sellerFromSettings(settings),
    billedTotal: counted.reduce((sum, inv) => sum + inv.total, 0),
    paidTotal: counted.reduce((sum, inv) => sum + inv.amountPaid, 0),
    outstandingTotal: unpaid.reduce((sum, inv) => sum + inv.balance, 0),
    overdueTotal: overdue.reduce((sum, inv) => sum + inv.balance, 0),
    overdueCount: overdue.length,
    nextDue: next
      ? { number: next.number, dueDate: next.dueDate, balance: next.balance }
      : null,
  };
});
