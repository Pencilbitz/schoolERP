import 'server-only';

import { cache } from 'react';

import { createAdminClient } from '@/lib/supabase/server';
import {
  monthStart,
  type CommissionRow,
  type CommissionStatus,
  type PartnerRow,
  type PartnerSchoolRow,
  type PartnerSummary,
  type PayoutRow,
  type PayoutStatus,
} from '@/features/platform/partners/types';

/**
 * Reads for the channel-partner module.
 *
 * Through `createAdminClient` like every other platform read: these rows name
 * bank accounts and PANs, RLS admits only the super admin, and the grant was
 * already checked by `requireModule` in the page above.
 *
 * ── Why the totals are folded here and not asked for per row ───────────────
 * A partner list wants, for each partner, how many schools they brought, what
 * those schools are worth and what we still owe — four aggregates over two
 * tables. Asked per row that is 4N queries for a screen that shows twenty
 * partners. So the three tables are read ONCE each and folded in memory, which
 * is also what makes the list sortable on any of those figures without a
 * round trip. The programme is tens of partners and thousands of earnings, not
 * millions; when that stops being true this becomes a view.
 */

const num = (value: unknown): number => Number(value ?? 0);

export const listPartners = cache(async (): Promise<PartnerRow[]> => {
  const admin = createAdminClient();

  const [{ data: partners }, { data: orders }, { data: earnings }] = await Promise.all([
    admin.from('platform_partners').select('*').order('name'),
    admin
      .from('platform_purchase_orders')
      .select('id, partner_id, school_id, status, rate_per_student, estimated_students, billing_cycle')
      .not('partner_id', 'is', null),
    admin
      .from('platform_partner_commissions')
      .select('partner_id, amount, status, period_start'),
  ]);

  const ordersByPartner = new Map<string, typeof orders>();
  for (const order of orders ?? []) {
    if (!order.partner_id) continue;
    const list = ordersByPartner.get(order.partner_id) ?? [];
    list.push(order);
    ordersByPartner.set(order.partner_id, list);
  }

  return (partners ?? []).map((partner): PartnerRow => {
    const theirs = ordersByPartner.get(partner.id) ?? [];
    const live = theirs.filter((o) => o.status === 'approved' && o.school_id);

    let earnedTotal = 0;
    let paidTotal = 0;
    let owedTotal = 0;
    let lastEarnedOn: string | null = null;

    for (const earning of earnings ?? []) {
      if (earning.partner_id !== partner.id) continue;
      if (earning.status === 'cancelled') continue;
      const amount = num(earning.amount);
      earnedTotal += amount;
      if (earning.status === 'paid') paidTotal += amount;
      else owedTotal += amount;
      if (!lastEarnedOn || earning.period_start > lastEarnedOn) lastEarnedOn = earning.period_start;
    }

    /*
      What the schools they brought bill us each month, levelled: a yearly
      order is a twelfth of its own charge in any given month, or the figure
      swings wildly depending on which month you look at it.
    */
    const schoolsMonthly = live.reduce((sum, order) => {
      const perPeriod = num(order.rate_per_student) * num(order.estimated_students);
      const months = order.billing_cycle === 'yearly' ? 12 : order.billing_cycle === 'half_yearly' ? 6 : 1;
      return sum + perPeriod / months;
    }, 0);

    return {
      id: partner.id,
      code: partner.code,
      name: partner.name,
      kind: partner.kind,
      status: partner.status,
      contactName: partner.contact_name,
      email: partner.email,
      phone: partner.phone,
      city: partner.city,
      pan: partner.pan,
      gstin: partner.gstin,
      tdsPercent: num(partner.tds_percent),
      defaultCommissionKind: partner.default_commission_kind,
      defaultCommissionValue: num(partner.default_commission_value),
      signedOn: partner.signed_on,
      createdAt: partner.created_at,
      schoolCount: theirs.length,
      liveSchoolCount: live.length,
      earnedTotal,
      paidTotal,
      owedTotal,
      schoolsMonthly,
      lastEarnedOn,
    };
  });
});

export function summarisePartners(rows: PartnerRow[], payouts: PayoutRow[]): PartnerSummary {
  const thisMonthStart = monthStart(new Date().toISOString().slice(0, 10));

  return {
    partners: rows.length,
    active: rows.filter((row) => row.status === 'active').length,
    schools: rows.reduce((sum, row) => sum + row.liveSchoolCount, 0),
    earnedTotal: rows.reduce((sum, row) => sum + row.earnedTotal, 0),
    paidTotal: rows.reduce((sum, row) => sum + row.paidTotal, 0),
    owedTotal: rows.reduce((sum, row) => sum + row.owedTotal, 0),
    thisMonth: payouts
      .filter((payout) => payout.periodStart === thisMonthStart && payout.status !== 'cancelled')
      .reduce((sum, payout) => sum + payout.grossAmount, 0),
    payoutsAwaitingApproval: payouts.filter((p) => p.status === 'draft').length,
    payoutsApprovedUnpaid: payouts.filter((p) => p.status === 'approved').length,
  };
}

export const getPartner = cache(async (partnerId: string): Promise<PartnerRow | null> => {
  const all = await listPartners();
  return all.find((row) => row.id === partnerId) ?? null;
});

/** The schools one partner brought, and what each has earned them. */
export const listPartnerSchools = cache(async (partnerId: string): Promise<PartnerSchoolRow[]> => {
  const admin = createAdminClient();

  const [{ data: orders }, { data: earnings }] = await Promise.all([
    admin
      .from('platform_purchase_orders')
      /* One string literal, not a concatenation: the typed client parses the
         select list at the TYPE level, and a `+` leaves it `string` — every
         column then comes back as `GenericStringError`. */
      .select(
        'id, po_number, school_id, status, rate_per_student, billing_cycle, commission_kind, commission_value, commission_periods, first_invoice_on, contract_end, estimated_students, application_id',
      )
      .eq('partner_id', partnerId)
      .order('created_at', { ascending: false }),
    admin
      .from('platform_partner_commissions')
      .select('purchase_order_id, amount, status')
      .eq('partner_id', partnerId),
  ]);

  const schoolIds = (orders ?? []).map((o) => o.school_id).filter((id): id is string => Boolean(id));
  const applicationIds = (orders ?? []).map((o) => o.application_id);

  const [{ data: schools }, { data: applications }] = await Promise.all([
    schoolIds.length
      ? admin.from('schools').select('id, name, code').in('id', schoolIds)
      : Promise.resolve({ data: [] as { id: string; name: string; code: string }[] }),
    applicationIds.length
      ? admin.from('school_applications').select('id, school_name').in('id', applicationIds)
      : Promise.resolve({ data: [] as { id: string; school_name: string }[] }),
  ]);

  const schoolById = new Map((schools ?? []).map((s) => [s.id, s]));
  const nameByApplication = new Map((applications ?? []).map((a) => [a.id, a.school_name]));

  return (orders ?? []).map((order): PartnerSchoolRow => {
    const school = order.school_id ? schoolById.get(order.school_id) : undefined;
    let earnedTotal = 0;
    let owedTotal = 0;
    for (const earning of earnings ?? []) {
      if (earning.purchase_order_id !== order.id || earning.status === 'cancelled') continue;
      earnedTotal += num(earning.amount);
      if (earning.status !== 'paid') owedTotal += num(earning.amount);
    }

    return {
      purchaseOrderId: order.id,
      poNumber: order.po_number,
      schoolId: order.school_id,
      // A school that has not been created yet still has a name on its application.
      schoolName: school?.name ?? nameByApplication.get(order.application_id) ?? 'Not created yet',
      schoolCode: school?.code ?? null,
      poStatus: order.status,
      ratePerStudent: num(order.rate_per_student),
      billingCycle: order.billing_cycle,
      commissionKind: order.commission_kind,
      commissionValue: order.commission_value === null ? null : num(order.commission_value),
      commissionPeriods: order.commission_periods,
      firstInvoiceOn: order.first_invoice_on,
      contractEnd: order.contract_end,
      students: order.estimated_students,
      earnedTotal,
      owedTotal,
    };
  });
});

const COMMISSION_STATUSES: readonly CommissionStatus[] = [
  'accrued',
  'payable',
  'paid',
  'cancelled',
];

/** A query string is anything at all until this says otherwise. */
function isCommissionStatus(value: string): value is CommissionStatus {
  return (COMMISSION_STATUSES as readonly string[]).includes(value);
}

export interface CommissionFilters {
  partnerId?: string;
  status?: string;
  month?: string;
  q?: string;
}

export const listCommissions = cache(
  async (filters: CommissionFilters = {}): Promise<CommissionRow[]> => {
    const admin = createAdminClient();

    let query = admin
      .from('platform_partner_commissions')
      .select('*')
      .order('period_start', { ascending: false })
      .limit(1000);

    if (filters.partnerId) query = query.eq('partner_id', filters.partnerId);
    if (filters.status && filters.status !== 'all' && isCommissionStatus(filters.status)) {
      query = query.eq('status', filters.status);
    }
    if (filters.month) {
      const start = monthStart(filters.month);
      const end = new Date(`${start}T00:00:00`);
      end.setMonth(end.getMonth() + 1);
      const endIso = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-01`;
      query = query.gte('period_start', start).lt('period_start', endIso);
    }

    const { data: rows } = await query;
    if (!rows?.length) return [];

    const partnerIds = [...new Set(rows.map((r) => r.partner_id))];
    const schoolIds = [...new Set(rows.map((r) => r.school_id).filter((id): id is string => Boolean(id)))];
    const invoiceIds = [...new Set(rows.map((r) => r.invoice_id).filter((id): id is string => Boolean(id)))];
    const payoutIds = [...new Set(rows.map((r) => r.payout_id).filter((id): id is string => Boolean(id)))];

    const [{ data: partners }, { data: schools }, { data: invoices }, { data: payouts }] =
      await Promise.all([
        admin.from('platform_partners').select('id, name, code').in('id', partnerIds),
        schoolIds.length
          ? admin.from('schools').select('id, name, code').in('id', schoolIds)
          : Promise.resolve({ data: [] as { id: string; name: string; code: string }[] }),
        invoiceIds.length
          ? admin.from('billing_invoices').select('id, number').in('id', invoiceIds)
          : Promise.resolve({ data: [] as { id: string; number: string | null }[] }),
        payoutIds.length
          ? admin.from('platform_partner_payouts').select('id, reference').in('id', payoutIds)
          : Promise.resolve({ data: [] as { id: string; reference: string | null }[] }),
      ]);

    const partnerById = new Map((partners ?? []).map((p) => [p.id, p]));
    const schoolById = new Map((schools ?? []).map((s) => [s.id, s]));
    const invoiceById = new Map((invoices ?? []).map((i) => [i.id, i]));
    const payoutById = new Map((payouts ?? []).map((p) => [p.id, p]));

    const mapped = rows.map((row): CommissionRow => {
      const partner = partnerById.get(row.partner_id);
      const school = row.school_id ? schoolById.get(row.school_id) : undefined;
      return {
        id: row.id,
        partnerId: row.partner_id,
        partnerName: partner?.name ?? 'Unknown partner',
        partnerCode: partner?.code ?? '',
        schoolId: row.school_id,
        schoolName: school?.name ?? 'Unknown school',
        schoolCode: school?.code ?? null,
        invoiceId: row.invoice_id,
        invoiceNumber: row.invoice_id ? (invoiceById.get(row.invoice_id)?.number ?? null) : null,
        payoutId: row.payout_id,
        payoutReference: row.payout_id ? (payoutById.get(row.payout_id)?.reference ?? null) : null,
        periodStart: row.period_start,
        periodEnd: row.period_end,
        basisKind: row.basis_kind,
        basisValue: num(row.basis_value),
        students: row.students,
        invoiceSubtotal: num(row.invoice_subtotal),
        invoiceTotal: num(row.invoice_total),
        amount: num(row.amount),
        status: row.status as CommissionStatus,
        holdReason: row.hold_reason,
      };
    });

    const needle = filters.q?.trim().toLowerCase();
    if (!needle) return mapped;
    return mapped.filter((row) =>
      [row.partnerName, row.partnerCode, row.schoolName, row.schoolCode, row.invoiceNumber]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(needle)),
    );
  },
);

export const listPayouts = cache(async (partnerId?: string): Promise<PayoutRow[]> => {
  const admin = createAdminClient();

  let query = admin
    .from('platform_partner_payouts')
    .select('*')
    .order('period_start', { ascending: false })
    .limit(500);
  if (partnerId) query = query.eq('partner_id', partnerId);

  const { data: rows } = await query;
  if (!rows?.length) return [];

  const partnerIds = [...new Set(rows.map((r) => r.partner_id))];
  const [{ data: partners }, { data: lines }] = await Promise.all([
    admin.from('platform_partners').select('id, name, code').in('id', partnerIds),
    admin
      .from('platform_partner_commissions')
      .select('payout_id, status')
      .in('payout_id', rows.map((r) => r.id)),
  ]);

  const partnerById = new Map((partners ?? []).map((p) => [p.id, p]));
  const countByPayout = new Map<string, number>();
  for (const line of lines ?? []) {
    if (!line.payout_id || line.status === 'cancelled') continue;
    countByPayout.set(line.payout_id, (countByPayout.get(line.payout_id) ?? 0) + 1);
  }

  return rows.map((row): PayoutRow => {
    const partner = partnerById.get(row.partner_id);
    return {
      id: row.id,
      reference: row.reference,
      partnerId: row.partner_id,
      partnerName: partner?.name ?? 'Unknown partner',
      partnerCode: partner?.code ?? '',
      periodStart: row.period_start,
      periodEnd: row.period_end,
      status: row.status as PayoutStatus,
      grossAmount: num(row.gross_amount),
      tdsAmount: num(row.tds_amount),
      netAmount: num(row.net_amount),
      lineCount: countByPayout.get(row.id) ?? 0,
      paidOn: row.paid_on,
      paidMethod: row.paid_method,
      paidReference: row.paid_reference,
      note: row.note,
      createdAt: row.created_at,
    };
  });
});

/**
 * What each partner has earned and not been paid, month by month.
 *
 * The payouts board needs this and not a total: a partner may be owed ₹924 for
 * September and nothing for November, and a board that offers to "prepare
 * November" because the TOTAL is positive produces an empty payout somebody
 * then has to cancel. Keyed `partnerId|YYYY-MM-01`.
 */
export const listUnpaidByMonth = cache(async (): Promise<Record<string, number>> => {
  const admin = createAdminClient();
  const { data } = await admin
    .from('platform_partner_commissions')
    .select('partner_id, period_start, amount, status')
    .in('status', ['accrued', 'payable']);

  const out: Record<string, number> = {};
  for (const row of data ?? []) {
    const key = `${row.partner_id}|${monthStart(row.period_start)}`;
    out[key] = (out[key] ?? 0) + num(row.amount);
  }
  return out;
});

/** Partners a purchase-order form may choose from. */
export const listPartnerOptions = cache(
  async (): Promise<{ id: string; code: string; name: string; kind: string; value: number }[]> => {
    const admin = createAdminClient();
    const { data } = await admin
      .from('platform_partners')
      .select('id, code, name, default_commission_kind, default_commission_value')
      .eq('status', 'active')
      .order('name');
    return (data ?? []).map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      kind: row.default_commission_kind,
      value: num(row.default_commission_value),
    }));
  },
);
