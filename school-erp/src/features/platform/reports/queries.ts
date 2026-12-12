import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';
import { isPreIssue, type InvoiceStatus } from '@/features/platform/billing/types';

/**
 * The platform's own numbers.
 *
 * ── Built from what already exists, not from a new warehouse ──────────────
 * The reports spec describes a report BUILDER — pick the data, the columns,
 * the filters, schedule the delivery. That is a module, and it is still
 * deferred. What was missing in the meantime is simpler and more useful: the
 * five questions an operator actually asks at month end, answered from the
 * tables that already hold the answers.
 *
 * Every figure here names where it came from, because a revenue number whose
 * provenance is unclear is a number nobody will sign off:
 *
 *   revenue   — `billing_invoices`, issued only, void and pre-issue excluded
 *   growth    — `schools.created_at`
 *   usage     — `tenant_usage`, which 0620 finally made true
 *   services  — `billing_invoice_lines`, grouped by HSN/SAC
 *   arrears   — open balances by age
 */

/** A month bucket, `YYYY-MM`, oldest first. */
export interface MonthPoint {
  month: string;
  label: string;
}

export interface RevenuePoint extends MonthPoint {
  billed: number;
  collected: number;
  tax: number;
  invoices: number;
}

export interface GrowthPoint extends MonthPoint {
  joined: number;
  /** Running total of live schools at the end of that month. */
  total: number;
}

export interface UsagePoint extends MonthPoint {
  sms: number;
  email: number;
  push: number;
  storageMb: number;
}

export interface ServiceLine {
  hsnSac: string;
  description: string;
  lines: number;
  taxable: number;
  tax: number;
}

export interface AgeingBucket {
  label: string;
  count: number;
  amount: number;
}

export interface PlatformReports {
  revenue: RevenuePoint[];
  growth: GrowthPoint[];
  usage: UsagePoint[];
  services: ServiceLine[];
  ageing: AgeingBucket[];
  totals: {
    billed: number;
    collected: number;
    outstanding: number;
    tax: number;
    schools: number;
    /** Money billed in the last full month, against the one before it. */
    lastMonth: number;
    priorMonth: number;
  };
  /** The window these figures cover, stated so nobody guesses. */
  from: string;
  to: string;
}

/** `YYYY-MM` for a timestamp, in local terms — never via `toISOString`. */
function monthKey(value: string): string {
  return value.slice(0, 7);
}

function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
}

/**
 * The last `count` months ending with `endKey`, oldest first.
 *
 * Built as a dense spine rather than from whatever months happen to carry rows,
 * because a chart that silently omits a month with no revenue draws a flat line
 * through it and reports the gap as continuity.
 */
function monthSpine(endKey: string, count: number): string[] {
  const [y, m] = endKey.split('-').map(Number);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

export async function getPlatformReports(months = 12): Promise<PlatformReports> {
  const admin = createAdminClient();

  const [{ data: invoices }, { data: lines }, { data: schools }, { data: usage }] =
    await Promise.all([
      admin
        .from('billing_invoices')
        .select('id, status, total, tax_total, amount_paid, balance, issued_at, due_date, created_at'),
      admin.from('billing_invoice_lines').select('invoice_id, description, hsn_sac, amount, tax_amount'),
      admin.from('schools').select('id, created_at, is_active'),
      admin.from('tenant_usage').select('period, sms_count, email_count, push_count, storage_mb'),
    ]);

  /*
    "Live" is the same test the billing summary uses: issued, not void. A
    pre-issue invoice has a total and counting it would overstate revenue by
    the size of the approval queue — the one figure nobody wants to find wrong
    at month end. 0621's replacements are 'open'/'paid' and their voided
    originals are excluded, so a corrected period counts exactly once.
  */
  const live = (invoices ?? []).filter(
    (i) => i.status !== 'void' && !isPreIssue(i.status as InvoiceStatus),
  );
  const liveIds = new Set(live.map((i) => i.id));

  const today = new Date();
  const endKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const spine = monthSpine(endKey, months);
  const inWindow = new Set(spine);

  const revenueBy = new Map<string, RevenuePoint>();
  for (const key of spine) {
    revenueBy.set(key, { month: key, label: monthLabel(key), billed: 0, collected: 0, tax: 0, invoices: 0 });
  }
  for (const inv of live) {
    const key = monthKey(inv.issued_at ?? inv.created_at);
    const point = revenueBy.get(key);
    if (!point) continue;
    point.billed += Number(inv.total ?? 0);
    point.collected += Number(inv.amount_paid ?? 0);
    point.tax += Number(inv.tax_total ?? 0);
    point.invoices += 1;
  }

  // Growth. The running total counts every school that existed by the end of
  // each month, including ones created before the window opened — otherwise
  // the first bar reports the platform as having just been founded.
  // `is_active`, not a status column — `schools` has no such column. A
  // deactivated tenant is excluded from the running total but keeps its
  // revenue history, which is why this filter is here and not on `live`.
  const liveSchools = (schools ?? []).filter((s) => s.is_active);
  const joinedBy = new Map<string, number>();
  for (const s of liveSchools) {
    const key = monthKey(s.created_at);
    joinedBy.set(key, (joinedBy.get(key) ?? 0) + 1);
  }
  const before = liveSchools.filter((s) => monthKey(s.created_at) < spine[0]).length;
  let running = before;
  const growth: GrowthPoint[] = spine.map((key) => {
    running += joinedBy.get(key) ?? 0;
    return { month: key, label: monthLabel(key), joined: joinedBy.get(key) ?? 0, total: running };
  });

  const usageBy = new Map<string, UsagePoint>();
  for (const key of spine) {
    usageBy.set(key, { month: key, label: monthLabel(key), sms: 0, email: 0, push: 0, storageMb: 0 });
  }
  for (const u of usage ?? []) {
    const key = monthKey(u.period);
    const point = usageBy.get(key);
    if (!point) continue;
    point.sms += u.sms_count ?? 0;
    point.email += u.email_count ?? 0;
    point.push += u.push_count ?? 0;
    point.storageMb += Number(u.storage_mb ?? 0);
  }

  // What was actually sold, by SAC code. Only lines on live invoices, and only
  // within the window — a line on a void invoice is not a supply.
  const invoiceMonth = new Map(live.map((i) => [i.id, monthKey(i.issued_at ?? i.created_at)]));
  const serviceBy = new Map<string, ServiceLine>();
  for (const line of lines ?? []) {
    if (!liveIds.has(line.invoice_id)) continue;
    const month = invoiceMonth.get(line.invoice_id);
    if (!month || !inWindow.has(month)) continue;

    const code = line.hsn_sac ?? '—';
    const row = serviceBy.get(code) ?? {
      hsnSac: code,
      description: line.description,
      lines: 0,
      taxable: 0,
      tax: 0,
    };
    row.lines += 1;
    row.taxable += Number(line.amount ?? 0);
    row.tax += Number(line.tax_amount ?? 0);
    serviceBy.set(code, row);
  }

  // Arrears by age. Buckets rather than a mean, because one invoice 200 days
  // late and four a week late average to something that describes neither.
  const open = live.filter((i) => Number(i.balance ?? 0) > 0 && i.status !== 'written_off');
  const buckets: AgeingBucket[] = [
    { label: 'Not yet due', count: 0, amount: 0 },
    { label: '1–30 days', count: 0, amount: 0 },
    { label: '31–60 days', count: 0, amount: 0 },
    { label: '61–90 days', count: 0, amount: 0 },
    { label: 'Over 90 days', count: 0, amount: 0 },
  ];
  const todayMs = Date.now();
  for (const inv of open) {
    const amount = Number(inv.balance ?? 0);
    const due = inv.due_date ? new Date(`${inv.due_date}T00:00:00Z`).getTime() : null;
    const daysLate = due === null ? -1 : Math.floor((todayMs - due) / 86_400_000);
    const idx =
      daysLate <= 0 ? 0 : daysLate <= 30 ? 1 : daysLate <= 60 ? 2 : daysLate <= 90 ? 3 : 4;
    buckets[idx].count += 1;
    buckets[idx].amount += amount;
  }

  const revenue = spine.map((k) => revenueBy.get(k)!);
  const lastMonth = revenue[revenue.length - 2]?.billed ?? 0;
  const priorMonth = revenue[revenue.length - 3]?.billed ?? 0;

  return {
    revenue,
    growth,
    usage: spine.map((k) => usageBy.get(k)!),
    services: [...serviceBy.values()].sort((a, b) => b.taxable - a.taxable),
    ageing: buckets,
    totals: {
      billed: live.reduce((sum, i) => sum + Number(i.total ?? 0), 0),
      collected: live.reduce((sum, i) => sum + Number(i.amount_paid ?? 0), 0),
      outstanding: open.reduce((sum, i) => sum + Number(i.balance ?? 0), 0),
      tax: live.reduce((sum, i) => sum + Number(i.tax_total ?? 0), 0),
      schools: liveSchools.length,
      lastMonth,
      priorMonth,
    },
    from: spine[0],
    to: spine[spine.length - 1],
  };
}
