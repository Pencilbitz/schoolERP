import 'server-only';

import { cache } from 'react';

import {
  daysUntil,
  type BillingCycle,
  type BillingFilters,
  type BillingSummary,
  type InvoiceDetail,
  type InvoiceKind,
  type InvoiceLine,
  type InvoicePayment,
  type InvoiceRow,
  type CreditNoteReason,
  type CreditNoteRow,
  type CreditNoteStatus,
  type CreditNoteSummary,
  type DunningCard,
  type DunningChannel,
  type DunningColumn,
  type DunningStage,
  type DunningSummary,
  type BillingSeller,
  isPreIssue,
  sellerFromSettings,
  type InvoiceStatus,
  type PaymentMethod,
} from '@/features/platform/billing/types';
import type { BillingCreditNoteRow } from '@/types/database';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Every platform invoice in one list, newest first.
 *
 * Driven from `billing_invoices` and decorated with the school it belongs to.
 * The money is read, never recomputed: the invoice froze its totals the moment
 * it left draft (migration 0582's immutability trigger), so this is a faithful
 * transcription, not a second calculation that could disagree.
 */
export const listInvoices = cache(async (): Promise<InvoiceRow[]> => {
  const admin = createAdminClient();

  const [{ data: invoices }, { data: schools }] = await Promise.all([
    admin
      .from('billing_invoices')
      .select(
        'id, number, school_id, kind, status, cycle, currency, subtotal, discount_total, tax_total, total, amount_paid, balance, period_start, period_end, usage_period_start, usage_period_end, issued_at, due_date, paid_at, created_at, purchase_order_id, student_count, billable_students, rate_per_student, counted_on, approved_at, approved_by, rejection_reason',
      )
      .order('created_at', { ascending: false }),
    admin.from('schools').select('id, name, code'),
  ]);

  const schoolById = new Map((schools ?? []).map((s) => [s.id, s]));

  // The order number and the approver's name, resolved in one read each rather
  // than per row: this list runs to every invoice the platform has ever cut.
  const orderIds = [...new Set((invoices ?? []).map((i) => i.purchase_order_id).filter(Boolean))];
  const approverIds = [...new Set((invoices ?? []).map((i) => i.approved_by).filter(Boolean))];

  const [{ data: orders }, { data: approvers }] = await Promise.all([
    orderIds.length
      ? admin.from('platform_purchase_orders').select('id, po_number').in('id', orderIds as string[])
      : Promise.resolve({ data: [] as { id: string; po_number: string | null }[] }),
    approverIds.length
      ? admin.from('profiles').select('id, full_name, email').in('id', approverIds as string[])
      : Promise.resolve({ data: [] as { id: string; full_name: string | null; email: string | null }[] }),
  ]);

  const poById = new Map((orders ?? []).map((o) => [o.id, o.po_number]));
  const approverById = new Map(
    (approvers ?? []).map((p) => [p.id, p.full_name ?? p.email ?? 'Unknown']),
  );

  return (invoices ?? []).map((inv): InvoiceRow => {
    const school = inv.school_id ? schoolById.get(inv.school_id) : null;
    return {
      id: inv.id,
      number: inv.number ?? null,
      schoolId: inv.school_id ?? null,
      schoolName: school?.name ?? 'Unknown school',
      schoolCode: school?.code ?? null,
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
      poNumber: inv.purchase_order_id ? (poById.get(inv.purchase_order_id) ?? null) : null,
      studentCount: inv.student_count ?? null,
      billableStudents: inv.billable_students ?? null,
      ratePerStudent: inv.rate_per_student === null ? null : Number(inv.rate_per_student),
      countedOn: inv.counted_on ?? null,
      approvedAt: inv.approved_at ?? null,
      approvedByName: inv.approved_by ? (approverById.get(inv.approved_by) ?? null) : null,
      rejectionReason: inv.rejection_reason ?? null,
    };
  });
});

/** The stat strip. One pass over the list — collected is cash in, not invoiced. */
export function summariseInvoices(rows: InvoiceRow[]): BillingSummary {
  /*
    "Live" means issued. 0588 added two pre-issue states, and both have to be
    excluded here: an invoice awaiting approval has a total, and counting it as
    issued would overstate revenue by the size of the approval queue — the
    exact figure nobody wants to discover is wrong at month end.
  */
  const pending = rows.filter((r) => r.status === 'pending_approval');
  const live = rows.filter(
    (r) => r.status !== 'void' && r.status !== 'draft' && !isPreIssue(r.status),
  );
  const issued = live.reduce((sum, r) => sum + r.total, 0);
  const collected = live.reduce((sum, r) => sum + r.amountPaid, 0);
  const outstanding = live
    .filter((r) => r.status !== 'written_off')
    .reduce((sum, r) => sum + r.balance, 0);
  const overdueRows = live.filter((r) => r.status === 'overdue' || (r.balance > 0 && (r.daysToDue ?? 1) < 0));
  return {
    issued,
    collected,
    outstanding,
    overdue: overdueRows.reduce((sum, r) => sum + r.balance, 0),
    overdueCount: overdueRows.length,
    draftCount: rows.filter((r) => r.status === 'draft').length,
    openCount: rows.filter((r) => r.status === 'open' || r.status === 'partially_paid').length,
    paidCount: rows.filter((r) => r.status === 'paid').length,
    pendingCount: pending.length,
    pendingTotal: pending.reduce((sum, r) => sum + r.total, 0),
  };
}

const WINDOWS = new Set(['overdue', 'due_soon', 'unpaid', 'this_fy']);

/** Pure, testable, and identical to the drill-through links the stats carry. */
export function filterInvoices(rows: InvoiceRow[], filters: BillingFilters): InvoiceRow[] {
  let out = rows;

  const q = filters.q?.trim().toLowerCase();
  if (q) {
    out = out.filter(
      (r) =>
        r.schoolName.toLowerCase().includes(q) ||
        (r.schoolCode ?? '').toLowerCase().includes(q) ||
        (r.number ?? '').toLowerCase().includes(q),
    );
  }

  if (filters.status && filters.status !== 'all') {
    out = out.filter((r) => r.status === filters.status);
  }

  if (filters.cycle && filters.cycle !== 'all') {
    out = out.filter((r) => r.cycle === filters.cycle);
  }

  if (filters.window && WINDOWS.has(filters.window)) {
    switch (filters.window) {
      case 'overdue':
        out = out.filter((r) => r.balance > 0 && (r.daysToDue ?? 1) < 0);
        break;
      case 'due_soon':
        out = out.filter((r) => r.balance > 0 && (r.daysToDue ?? 99) >= 0 && (r.daysToDue ?? 99) <= 14);
        break;
      case 'unpaid':
        out = out.filter((r) => r.balance > 0 && r.status !== 'void' && r.status !== 'written_off');
        break;
    }
  }

  const sort = filters.sort ?? 'newest';
  const sorted = [...out];
  sorted.sort((a, b) => {
    switch (sort) {
      case 'oldest':
        return a.createdAt.localeCompare(b.createdAt);
      case 'amount':
        return b.total - a.total;
      case 'balance':
        return b.balance - a.balance;
      case 'due':
        return (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999');
      default:
        return b.createdAt.localeCompare(a.createdAt);
    }
  });
  return sorted;
}

/** One invoice, its lines and its payments, for the detail screen. */
export async function getInvoice(id: string): Promise<InvoiceDetail | null> {
  const admin = createAdminClient();

  const { data: inv } = await admin
    .from('billing_invoices')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (!inv) return null;

  const [{ data: school }, { data: account }, { data: lines }, { data: payments }, { data: credits }] =
    await Promise.all([
    inv.school_id
      ? admin.from('schools').select('id, name, code').eq('id', inv.school_id).maybeSingle()
      : Promise.resolve({ data: null }),
    admin
      .from('billing_accounts')
      .select(
        'id, legal_name, gstin, state_code, billing_email, payment_terms_days, address_line1, address_line2, city, postal_code',
      )
      .eq('id', inv.billing_account_id)
      .maybeSingle(),
    admin
      .from('billing_invoice_lines')
      .select('*')
      .eq('invoice_id', id)
      .order('line_no', { ascending: true }),
    admin
      .from('billing_payments')
      .select('id, number, amount, method, status, reference, gateway, received_at')
      .eq('invoice_id', id)
      .order('received_at', { ascending: false }),
    admin
      .from('billing_credit_notes')
      .select('*')
      .eq('invoice_id', id)
      .order('created_at', { ascending: false }),
  ]);

  // The order it was raised under, and who approved it. Second wave because
  // both ids come off the invoice row that the first wave was fetching.
  const [{ data: order }, { data: approver }] = await Promise.all([
    inv.purchase_order_id
      ? admin
          .from('platform_purchase_orders')
          .select('id, po_number')
          .eq('id', inv.purchase_order_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    inv.approved_by
      ? admin.from('profiles').select('full_name, email').eq('id', inv.approved_by).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return {
    id: inv.id,
    number: inv.number ?? null,
    schoolId: inv.school_id ?? null,
    schoolName: school?.name ?? 'Unknown school',
    schoolCode: school?.code ?? null,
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
    poNumber: order?.po_number ?? null,
    studentCount: inv.student_count ?? null,
    billableStudents: inv.billable_students ?? null,
    ratePerStudent: inv.rate_per_student === null ? null : Number(inv.rate_per_student),
    countedOn: inv.counted_on ?? null,
    approvedAt: inv.approved_at ?? null,
    approvedByName: approver ? (approver.full_name ?? approver.email ?? 'Unknown') : null,
    rejectionReason: inv.rejection_reason ?? null,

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
    lines: (lines ?? []).map(
      (l): InvoiceLine => ({
        id: l.id,
        lineNo: l.line_no,
        description: l.description,
        detail: l.detail ?? null,
        hsnSac: l.hsn_sac ?? null,
        quantity: Number(l.quantity ?? 1),
        unitPrice: Number(l.unit_price ?? 0),
        discount: Number(l.discount ?? 0),
        amount: Number(l.amount ?? 0),
        taxComponents: Array.isArray(l.tax_components)
          ? (l.tax_components as InvoiceLine['taxComponents'])
          : [],
        taxAmount: Number(l.tax_amount ?? 0),
      }),
    ),
    payments: (payments ?? []).map(
      (p): InvoicePayment => ({
        id: p.id,
        number: p.number ?? null,
        amount: Number(p.amount ?? 0),
        method: p.method as PaymentMethod,
        status: p.status,
        reference: p.reference ?? null,
        gateway: p.gateway ?? null,
        receivedAt: p.received_at,
      }),
    ),
    credits: (credits ?? []).map((cn) =>
      toCreditNoteRow(
        cn,
        school ? new Map([[school.id, school]]) : new Map(),
        inv.number ? new Map([[inv.id, inv.number]]) : new Map(),
      ),
    ),
  };
}


/** Shapes a raw credit-note row, decorated with its school and invoice number. */
function toCreditNoteRow(
  cn: BillingCreditNoteRow,
  schoolById: Map<string, { id: string; name: string; code: string }>,
  invoiceNumberById: Map<string, string | null>,
): CreditNoteRow {
  const school = cn.school_id ? schoolById.get(cn.school_id) : null;
  return {
    id: cn.id,
    number: cn.number ?? null,
    schoolId: cn.school_id ?? null,
    schoolName: school?.name ?? 'Unknown school',
    schoolCode: school?.code ?? null,
    invoiceId: cn.invoice_id ?? null,
    invoiceNumber: cn.invoice_id ? (invoiceNumberById.get(cn.invoice_id) ?? null) : null,
    reasonCode: cn.reason_code as CreditNoteReason,
    reason: cn.reason ?? null,
    currency: cn.currency ?? 'INR',
    subtotal: Number(cn.subtotal ?? 0),
    taxTotal: Number(cn.tax_total ?? 0),
    total: Number(cn.total ?? 0),
    status: cn.status as CreditNoteStatus,
    issuedAt: cn.issued_at ?? null,
    createdAt: cn.created_at,
  };
}

/** Every credit and debit note, newest first. */
export const listCreditNotes = cache(async (): Promise<CreditNoteRow[]> => {
  const admin = createAdminClient();
  const [{ data: notes }, { data: schools }, { data: invoices }] = await Promise.all([
    admin.from('billing_credit_notes').select('*').order('created_at', { ascending: false }),
    admin.from('schools').select('id, name, code'),
    admin.from('billing_invoices').select('id, number'),
  ]);

  const schoolById = new Map((schools ?? []).map((sc) => [sc.id, sc]));
  const invoiceNumberById = new Map((invoices ?? []).map((i) => [i.id, i.number ?? null]));

  return (notes ?? []).map((cn) => toCreditNoteRow(cn, schoolById, invoiceNumberById));
});

/** The credit-notes stat strip. `thisMonth` is the current calendar month. */
export function summariseCreditNotes(rows: CreditNoteRow[]): CreditNoteSummary {
  const live = rows.filter((r) => r.status !== 'void');
  const month = new Date().toISOString().slice(0, 7);
  return {
    issued: live.length,
    total: live.reduce((sum, r) => sum + r.total, 0),
    thisMonth: live
      .filter((r) => (r.issuedAt ?? r.createdAt).slice(0, 7) === month)
      .reduce((sum, r) => sum + r.total, 0),
  };
}


/**
 * The dunning board: every overdue invoice, placed in the funnel column its
 * latest chase put it in.
 *
 * An invoice with no chase yet but a passed due date sits in `due`; one that has
 * been chased sits in the stage of its most recent `billing_dunning_attempts`
 * row; a written-off invoice shows in `written_off` even once its balance is
 * zero, so the board is a true record of where each debt ended up.
 */
export const listDunning = cache(async (): Promise<DunningCard[]> => {
  const admin = createAdminClient();
  const today = new Date().toISOString().slice(0, 10);

  const [{ data: invoices }, { data: schools }, { data: attempts }] = await Promise.all([
    admin
      .from('billing_invoices')
      .select('id, number, school_id, status, balance, due_date')
      .in('status', ['open', 'partially_paid', 'overdue', 'written_off']),
    admin.from('schools').select('id, name, code'),
    admin
      .from('billing_dunning_attempts')
      .select('invoice_id, stage, channel, created_at')
      .order('created_at', { ascending: true }),
  ]);

  const schoolById = new Map((schools ?? []).map((sc) => [sc.id, sc]));

  // Latest attempt per invoice, plus a count.
  const latest = new Map<string, { stage: DunningStage; channel: DunningChannel | null; at: string }>();
  const counts = new Map<string, number>();
  for (const a of attempts ?? []) {
    counts.set(a.invoice_id, (counts.get(a.invoice_id) ?? 0) + 1);
    latest.set(a.invoice_id, {
      stage: a.stage as DunningStage,
      channel: (a.channel as DunningChannel | null) ?? null,
      at: a.created_at,
    });
  }

  const cards: DunningCard[] = [];
  for (const inv of invoices ?? []) {
    const last = latest.get(inv.id) ?? null;
    const overdue = Number(inv.balance) > 0 && (inv.due_date ?? '9999') < today;

    let column: DunningColumn | null = null;
    if (last) column = last.stage;
    else if (inv.status === 'written_off') column = 'written_off';
    else if (overdue) column = 'due';
    if (!column) continue; // not overdue and never chased — not on the board

    const school = inv.school_id ? schoolById.get(inv.school_id) : null;
    cards.push({
      invoiceId: inv.id,
      number: inv.number ?? null,
      schoolId: inv.school_id ?? null,
      schoolName: school?.name ?? 'Unknown school',
      schoolCode: school?.code ?? null,
      balance: Number(inv.balance ?? 0),
      dueDate: inv.due_date ?? null,
      daysOverdue: Math.max(0, -(daysUntil(inv.due_date) ?? 0)),
      column,
      attempts: counts.get(inv.id) ?? 0,
      lastStage: last?.stage ?? null,
      lastContactAt: last?.at ?? null,
      lastChannel: last?.channel ?? null,
    });
  }

  // Oldest debts first within each column.
  cards.sort((a, b) => b.daysOverdue - a.daysOverdue);
  return cards;
});

export function summariseDunning(cards: DunningCard[]): DunningSummary {
  return {
    overdue: cards.filter((c) => c.column !== 'written_off').length,
    amount: cards
      .filter((c) => c.column !== 'written_off')
      .reduce((sum, c) => sum + c.balance, 0),
    notChased: cards.filter((c) => c.column === 'due').length,
    suspended: cards.filter((c) => c.column === 'suspended').length,
  };
}


/** The platform's own billing identity, for invoice documents. */
export async function getBillingSeller(): Promise<BillingSeller> {
  const admin = createAdminClient();
  // `select('*')` and one shared mapper: 0620 added fifteen columns to this
  // row, and a column list here is one more place to forget one — which shows
  // up as a blank bank block on a printed invoice rather than as an error.
  const { data } = await admin.from('billing_settings').select('*').maybeSingle();
  return sellerFromSettings(data);
}


/**
 * How many invoices the generator WOULD create right now, without writing any.
 *
 * Lets the billing page show "12 due" on the Generate button, so an operator
 * sees the consequence before committing to it.
 *
 * Reads PURCHASE ORDERS, not subscriptions. Until 0588 this mirrored
 * `generate_due_invoices` and stepped each school's `school_subscriptions`
 * row; that generator is retired, and a count taken from it would have
 * reported schools that will never be billed and missed every school that
 * will. It mirrors `generate_po_invoices` closely enough to be a good
 * estimate — the function itself remains the source of truth, and it is the
 * one that decides.
 *
 * The headcount is not read here. The count is "how many invoices", and an
 * order whose school has nobody on its roll still bills if it carries a
 * minimum; the only orders skipped are those with no rate at all.
 */
export async function countDueInvoices(asOf = new Date()): Promise<number> {
  const admin = createAdminClient();
  const [{ data: orders }, { data: existing }] = await Promise.all([
    admin
      .from('platform_purchase_orders')
      .select('id, school_id, status, billing_cycle, first_invoice_on, contract_end, rate_per_student')
      .eq('status', 'approved'),
    admin.from('billing_invoices').select('purchase_order_id, period_start, status'),
  ]);

  // Void and withdrawn rows do not hold a period: the generator will re-cut it.
  const billed = new Set(
    (existing ?? [])
      .filter((row) => row.status !== 'void' && row.status !== 'rejected')
      .map((row) => `${row.purchase_order_id}:${row.period_start}`),
  );
  const months: Record<BillingCycle, number> = { monthly: 1, half_yearly: 6, yearly: 12 };

  let due = 0;
  for (const order of orders ?? []) {
    if (!order.school_id || !order.first_invoice_on) continue;
    if (Number(order.rate_per_student) <= 0) continue;

    const start = new Date(`${order.first_invoice_on}T00:00:00Z`);
    const end = order.contract_end ? new Date(`${order.contract_end}T00:00:00Z`) : null;
    const step = months[(order.billing_cycle as BillingCycle) ?? 'monthly'];

    for (let n = 0; n < 240; n++) {
      const period = new Date(start);
      period.setUTCMonth(period.getUTCMonth() + n * step);
      if (period.getTime() > asOf.getTime()) break;
      if (end && period.getTime() > end.getTime()) break;
      if (!billed.has(`${order.id}:${period.toISOString().slice(0, 10)}`)) due += 1;
    }
  }
  return due;
}

/* -------------------------------------------------------------------------- */
/* One school's ledger, for the tenant billing tab                             */
/* -------------------------------------------------------------------------- */

/**
 * Everything the console needs to answer "where does this school stand".
 *
 * The console already had two views of billing — every invoice across the
 * platform, and one invoice in full — and no way to see ONE SCHOOL's position
 * without filtering the global list by eye. That is the question a support call
 * actually opens with, and `/master/tenants/<id>/billing` was a placeholder.
 *
 * Reads the same tables the platform list reads, scoped to one school, and
 * excludes void from every total for the reason `summariseInvoices` gives: a
 * void document is not money owed or collected, and the status is what says so.
 */
export interface TenantLedger {
  account: {
    id: string;
    legalName: string;
    gstin: string | null;
    stateCode: string | null;
    billingEmail: string | null;
    creditBalance: number;
    isTaxExempt: boolean;
    paymentTermsDays: number;
  } | null;
  invoices: InvoiceRow[];
  payments: (InvoicePayment & { invoiceNumber: string | null })[];
  creditNotes: CreditNoteRow[];
  purchaseOrder: {
    id: string;
    number: string | null;
    status: string;
    ratePerStudent: number;
    minimumStudents: number;
    billingCycle: string;
    /** Metered services this order sells — empty means seats only. */
    meteredServices: string[];
  } | null;
  billed: number;
  collected: number;
  outstanding: number;
  overdue: number;
  credited: number;
  /** Null when nothing is owed. */
  nextDue: { number: string | null; dueDate: string | null; balance: number } | null;
}

export async function getTenantLedger(schoolId: string): Promise<TenantLedger> {
  const admin = createAdminClient();

  const { data: account } = await admin
    .from('billing_accounts')
    .select('*')
    .eq('school_id', schoolId)
    .maybeSingle();

  const [{ data: invoices }, { data: payments }, { data: credits }, { data: order }] =
    await Promise.all([
      admin
        .from('billing_invoices')
        .select('*')
        .eq('school_id', schoolId)
        .order('period_start', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false }),
      admin
        .from('billing_payments')
        .select('*')
        .eq('school_id', schoolId)
        .order('received_at', { ascending: false }),
      admin
        .from('billing_credit_notes')
        .select('*')
        .eq('school_id', schoolId)
        .order('created_at', { ascending: false }),
      admin
        .from('platform_purchase_orders')
        .select('id, po_number, status, rate_per_student, minimum_students, billing_cycle')
        .eq('school_id', schoolId)
        .maybeSingle(),
    ]);

  // Which metered services that order sells. Shown because an order selling
  // none bills the subscription and nothing else however much the school sends,
  // and that looks identical to "the meter is broken" from a support call.
  const { data: services } = order
    ? await admin
        .from('platform_purchase_order_services')
        .select('service_code')
        .eq('purchase_order_id', order.id)
    : { data: [] };

  const { data: rates } = await admin
    .from('platform_service_rates')
    .select('code, name, kind');
  const meteredByCode = new Map(
    (rates ?? []).filter((r) => r.kind === 'usage').map((r) => [r.code, r.name]),
  );

  const numberById = new Map((invoices ?? []).map((i) => [i.id, i.number]));

  const rows: InvoiceRow[] = (invoices ?? []).map((inv) => ({
    id: inv.id,
    number: inv.number ?? null,
    schoolId: inv.school_id ?? null,
    schoolName: '',
    schoolCode: null,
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
    poNumber: order?.po_number ?? null,
    studentCount: inv.student_count ?? null,
    billableStudents: inv.billable_students ?? null,
    ratePerStudent: inv.rate_per_student === null ? null : Number(inv.rate_per_student),
    countedOn: inv.counted_on ?? null,
    approvedAt: inv.approved_at ?? null,
    approvedByName: null,
    rejectionReason: inv.rejection_reason ?? null,
  }));

  // Void and pre-issue are excluded from every figure, for the reason
  // `summariseInvoices` sets out: a document nobody has approved is not a bill,
  // and a void one is neither owed nor collected.
  const live = rows.filter((r) => r.status !== 'void' && !isPreIssue(r.status));
  const unpaid = live.filter((r) => r.balance > 0 && r.status !== 'written_off');
  const overdueRows = unpaid.filter((r) => (r.daysToDue ?? 1) < 0);
  const next = [...unpaid].sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))[0];

  return {
    account: account
      ? {
          id: account.id,
          legalName: account.legal_name,
          gstin: account.gstin ?? null,
          stateCode: account.state_code ?? null,
          billingEmail: account.billing_email ?? null,
          creditBalance: Number(account.credit_balance ?? 0),
          isTaxExempt: account.is_tax_exempt,
          paymentTermsDays: account.payment_terms_days ?? 15,
        }
      : null,
    invoices: rows,
    payments: (payments ?? []).map((p) => ({
      id: p.id,
      number: p.number ?? null,
      amount: Number(p.amount ?? 0),
      method: p.method as PaymentMethod,
      status: p.status,
      reference: p.reference ?? null,
      gateway: p.gateway ?? null,
      receivedAt: p.received_at,
      invoiceNumber: p.invoice_id ? (numberById.get(p.invoice_id) ?? null) : null,
    })),
    creditNotes: (credits ?? []).map((c) => ({
      id: c.id,
      number: c.number ?? null,
      invoiceId: c.invoice_id ?? null,
      invoiceNumber: c.invoice_id ? (numberById.get(c.invoice_id) ?? null) : null,
      schoolId: c.school_id ?? null,
      schoolName: '',
      schoolCode: null,
      reasonCode: c.reason_code as CreditNoteReason,
      reason: c.reason ?? null,
      currency: c.currency ?? 'INR',
      subtotal: Number(c.subtotal ?? 0),
      taxTotal: Number(c.tax_total ?? 0),
      total: Number(c.total ?? 0),
      status: c.status as CreditNoteStatus,
      issuedAt: c.issued_at ?? null,
      createdAt: c.created_at,
    })),
    purchaseOrder: order
      ? {
          id: order.id,
          number: order.po_number ?? null,
          status: order.status,
          ratePerStudent: Number(order.rate_per_student ?? 0),
          minimumStudents: order.minimum_students ?? 0,
          billingCycle: order.billing_cycle,
          meteredServices: (services ?? [])
            .map((s) => meteredByCode.get(s.service_code))
            .filter((n): n is string => Boolean(n)),
        }
      : null,
    billed: live.reduce((sum, r) => sum + r.total, 0),
    collected: live.reduce((sum, r) => sum + r.amountPaid, 0),
    outstanding: unpaid.reduce((sum, r) => sum + r.balance, 0),
    overdue: overdueRows.reduce((sum, r) => sum + r.balance, 0),
    /*
      Only credit notes against a LIVE invoice count as money credited back.

      A note raised against an invoice that is now void is part of voiding it —
      a tax correction (0621) credits the wrong-split original in full and
      replaces it, so the school was never given anything. Counting those made
      this figure read "₹21,806.40 credited back" beside a billed total of
      exactly ₹21,806.40, which says the school paid for nothing at all.
    */
    credited: (credits ?? [])
      .filter((c) => c.status !== 'void')
      .filter((c) => {
        if (!c.invoice_id) return true;   // a standalone credit IS money back
        const against = (invoices ?? []).find((i) => i.id === c.invoice_id);
        return against ? against.status !== 'void' : true;
      })
      .reduce((sum, c) => sum + Number(c.total ?? 0), 0),
    nextDue: next
      ? { number: next.number, dueDate: next.dueDate, balance: next.balance }
      : null,
  };
}
