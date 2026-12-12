'use client';

import { stockStatusConfig } from '@/features/reports/config/stock-status';
import { ReportEngine } from '@/features/reports/ReportEngine';
import type { ReportConfig } from '@/features/reports/types';

/**
 * A report, resolved from its id on the client.
 *
 * ── Why this component exists ─────────────────────────────────────────────
 * `ReportEngine` is `'use client'`, and a `ReportConfig` carries functions —
 * `columns[].cell` renders a badge, `metrics[].calculate` sums a column. A
 * server component that hands one over fails at render with "Functions cannot
 * be passed directly to Client Components", and React swallows it per boundary:
 * the page still answers **200** and the table is simply absent.
 *
 * That is not hypothetical. `/inventory/reports/stock-status` did exactly this
 * from the day it was written; on 2026-08-20 a request produced nine copies of
 * the error and a page with no report in it, while `tsc`, `eslint` and G1 were
 * all green — none of them can see this class of failure.
 *
 * The fix is the one `src/features/exams/report-catalog.ts` uses: only a STRING
 * crosses the boundary, and the side that owns the functions resolves them. The
 * server still imports the config for its `viewName` and `filters`, which are
 * data; it just never passes it.
 */

import { itemPurchaseConfig } from '@/features/reports/config/item-purchase';
import { underExcessStockConfig } from '@/features/reports/config/under-excess-stock';
import { itemTransferConfig } from '@/features/reports/config/item-transfer';
import { stockAuditConfig } from '@/features/reports/config/stock-audit';
import { hsnSacSummaryConfig } from '@/features/reports/config/hsn-sac-summary';
import { issueReportConfig } from '@/features/reports/config/issue-report';
import { salesReportConfig } from '@/features/reports/config/sales-report';

const CONFIGS: Record<string, ReportConfig<never>> = {
  'stock-status': stockStatusConfig as unknown as ReportConfig<never>,
  'item-purchase': itemPurchaseConfig as unknown as ReportConfig<never>,
  'under-excess-stock': underExcessStockConfig as unknown as ReportConfig<never>,
  'item-transfer': itemTransferConfig as unknown as ReportConfig<never>,
  'stock-audit': stockAuditConfig as unknown as ReportConfig<never>,
  'hsn-sac-summary': hsnSacSummaryConfig as unknown as ReportConfig<never>,
  'issue-report': issueReportConfig as unknown as ReportConfig<never>,
  'sales-report': salesReportConfig as unknown as ReportConfig<never>,
  'item-sales': salesReportConfig as unknown as ReportConfig<never>, // mapping alias
};

export function ReportView({
  reportId,
  data,
  filterOptions,
  schoolName,
}: {
  reportId: string;
  data: unknown[];
  filterOptions: Record<string, { label: string; value: string }[]>;
  /** Heads the printed sheet and the workbook. */
  schoolName?: string;
}) {
  const config = CONFIGS[reportId];
  if (!config) return null;

  return (
    <ReportEngine
      config={config}
      data={data as never[]}
      filterOptions={filterOptions}
      /* The inventory report pages render no `PageHeader` of their own, so the
         engine still owns the title and the way back for this module — and only
         for this module. It used to be hard-coded inside the engine, which put
         a "Stock Management Reports" link on the examination reports too. */
      backTo={{ href: '/inventory/reports', label: 'Stock Management Reports' }}
      /* Every config in the map above is an inventory report, so the export
         grant is the inventory one. The examination reports reach the engine
         through `exam-reports.tsx` and name their own. */
      pageKey="inventory"
      schoolName={schoolName}
    />
  );
}
