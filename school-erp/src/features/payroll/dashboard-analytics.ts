import { createClient } from '@/lib/supabase/server';
import type { PayrollCycleStatus, PayrollComponentKind } from '@/types/database';

/**
 * What the payroll dashboard is built from.
 *
 * ── Only issued money is counted ────────────────────────────────────────────
 * A draft cycle is a calculation, not a payroll. It moves every time somebody
 * corrects a day count, and adding it to the year's spend produces a figure that
 * changes under the reader without anybody having been paid. So the trend and
 * the totals here are built from cycles that are `locked` or `paid` — money the
 * school has committed to — and drafts are counted separately, as work in
 * progress.
 *
 * ── Gross, net and deductions are three different questions ────────────────
 * Gross is what was earned, deductions are what was withheld, net is what left
 * the bank. They are never added together and never used interchangeably: the
 * cost to the school is gross, the cash out is net, and a dashboard that mixes
 * them misstates both.
 *
 * Computed in TypeScript from rows the caller can already see, so a reader whose
 * RLS scope is narrower than the school's gets an honest narrow answer.
 */

/** How many months of history the trend covers. */
export const TREND_MONTHS = 12;

export interface PayrollCycleSummary {
  id: string;
  month: string;
  label: string;
  status: PayrollCycleStatus;
  staff: number;
  gross: number;
  deductions: number;
  net: number;
  lopDays: number;
}

export interface PayrollDashboardAnalytics {
  cycles: PayrollCycleSummary[];
  /** Issued cycles only — the ones that represent money committed. */
  issued: PayrollCycleSummary[];
  /** Net paid per month across the window, oldest first. */
  netByMonth: { label: string; value: number }[];
  /** The most recent issued cycle, which every "last run" figure describes. */
  latest: PayrollCycleSummary | null;
  /** Where the gross went, by component kind. */
  byKind: Partial<Record<PayrollComponentKind, number>>;
  /** The biggest earnings components of the latest issued run. */
  topComponents: { name: string; value: number }[];
  /** Cycles still in draft — calculated and not committed. */
  drafts: number;
  /** Active staff with no salary structure: a run silently skips them. */
  uncovered: number;
  /** Active staff the latest issued run actually paid. */
  covered: number;
  /** Loans and advances still being recovered. */
  loans: { open: number; outstanding: number };
  /** Days lost to unpaid leave in the latest issued run. */
  lopDays: number;
}

const EMPTY: PayrollDashboardAnalytics = {
  cycles: [],
  issued: [],
  netByMonth: [],
  latest: null,
  byKind: {},
  topComponents: [],
  drafts: 0,
  uncovered: 0,
  covered: 0,
  loans: { open: 0, outstanding: 0 },
  lopDays: 0,
};

const monthLabel = (month: string) =>
  new Date(`${month.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-IN', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });

export async function loadPayrollDashboardAnalytics(): Promise<PayrollDashboardAnalytics> {
  const supabase = await createClient();

  const [cycles, staff, structures, loans] = await Promise.all([
    supabase
      .from('payroll_cycles')
      .select('id, month, status')
      .order('month', { ascending: false })
      .limit(TREND_MONTHS + 6),
    supabase.from('staff').select('id').eq('status', 'active'),
    supabase.from('salary_structures').select('staff_id').is('effective_to', null),
    supabase.from('staff_loans').select('id, principal, status'),
  ]);

  const cycleRows = cycles.data ?? [];
  if (cycleRows.length === 0) {
    const activeStaff = (staff.data ?? []).length;
    const withStructure = new Set((structures.data ?? []).map((row) => row.staff_id)).size;
    return { ...EMPTY, uncovered: Math.max(0, activeStaff - withStructure) };
  }

  const { data: items } = await supabase
    .from('payroll_items')
    .select('id, cycle_id, staff_id, gross, deductions, net, lop_days')
    .in(
      'cycle_id',
      cycleRows.map((cycle) => cycle.id),
    );

  const byCycle = new Map<
    string,
    { staff: number; gross: number; deductions: number; net: number; lopDays: number }
  >();
  for (const item of items ?? []) {
    const bucket = byCycle.get(item.cycle_id) ?? {
      staff: 0,
      gross: 0,
      deductions: 0,
      net: 0,
      lopDays: 0,
    };
    bucket.staff += 1;
    bucket.gross += item.gross;
    bucket.deductions += item.deductions;
    bucket.net += item.net;
    bucket.lopDays += item.lop_days;
    byCycle.set(item.cycle_id, bucket);
  }

  const summaries: PayrollCycleSummary[] = cycleRows.map((cycle) => {
    const totals = byCycle.get(cycle.id) ?? {
      staff: 0,
      gross: 0,
      deductions: 0,
      net: 0,
      lopDays: 0,
    };
    return {
      id: cycle.id,
      month: cycle.month,
      label: monthLabel(cycle.month),
      status: cycle.status as PayrollCycleStatus,
      ...totals,
    };
  });

  const issued = summaries.filter((cycle) => cycle.status !== 'draft');
  const latest = issued[0] ?? null;

  // Oldest first, and only the issued ones: a draft month plotted beside paid
  // ones draws a spike that nobody has been paid.
  const netByMonth = [...issued]
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-TREND_MONTHS)
    .map((cycle) => ({ label: cycle.label, value: cycle.net }));

  /* ---- Inside the latest run ---------------------------------------------- */

  const byKind: Partial<Record<PayrollComponentKind, number>> = {};
  const components = new Map<string, number>();

  if (latest) {
    const latestItemIds = (items ?? [])
      .filter((item) => item.cycle_id === latest.id)
      .map((item) => item.id);

    if (latestItemIds.length > 0) {
      const { data: lines } = await supabase
        .from('payroll_item_lines')
        .select('label, kind, amount')
        .in('item_id', latestItemIds.slice(0, 1000));

      for (const line of lines ?? []) {
        const kind = line.kind as PayrollComponentKind;
        byKind[kind] = (byKind[kind] ?? 0) + line.amount;
        if (kind === 'earning') {
          components.set(line.label, (components.get(line.label) ?? 0) + line.amount);
        }
      }
    }
  }

  const topComponents = [...components.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8);

  /* ---- Coverage and recovery ---------------------------------------------- */

  const activeStaff = (staff.data ?? []).length;
  const withStructure = new Set((structures.data ?? []).map((row) => row.staff_id)).size;

  // Outstanding is what has not been recovered, and recovery lives on the
  // instalment rows rather than on the loan: a loan carries its principal, and
  // each month's run marks one instalment `recovered`. Subtracting a stored
  // "recovered" column would be reading a number nothing maintains.
  const openLoans = (loans.data ?? []).filter((loan) => loan.status === 'active');
  const { data: instalments } = openLoans.length
    ? await supabase
        .from('staff_loan_instalments')
        .select('loan_id, amount, status')
        .in(
          'loan_id',
          openLoans.map((loan) => loan.id),
        )
    : { data: [] as { loan_id: string; amount: number; status: string }[] };

  const outstanding = (instalments ?? [])
    .filter((row) => row.status === 'pending')
    .reduce((sum, row) => sum + row.amount, 0);

  return {
    cycles: summaries,
    issued,
    netByMonth,
    latest,
    byKind,
    topComponents,
    drafts: summaries.filter((cycle) => cycle.status === 'draft').length,
    uncovered: Math.max(0, activeStaff - withStructure),
    covered: latest?.staff ?? 0,
    loans: { open: openLoans.length, outstanding },
    lopDays: latest?.lopDays ?? 0,
  };
}
