import { Banknote, BarChart3, HandCoins, Landmark, ReceiptText, Undo2 } from '@/components/icon-set';
import type { Metadata } from 'next';

import { FeePageHeader } from '@/features/fees/ui';
import {
  ReportIndex,
  reportIndexTotal,
  type ReportIndexGroup,
} from '@/components/shared/report-index';
import { Badge } from '@/components/ui/badge';
import { requirePage } from '@/lib/auth/session';
import {
  GROUP_PRESENTATION,
  REPORT_GROUPS,
  reportHref,
  reportsInGroup,
  type ReportGroup,
} from '@/features/fees/reports/definitions';

export const metadata: Metadata = { title: 'Fee reports' };

const GROUP_ICONS: Record<ReportGroup, typeof BarChart3> = {
  Collection: ReceiptText,
  Outstanding: HandCoins,
  Concessions: Banknote,
  Adjustments: Undo2,
  Banking: Landmark,
  Masters: BarChart3,
};

const GROUP_LABELS: Record<ReportGroup, string> = {
  Collection: 'Payments received',
  Outstanding: 'Unpaid fees',
  Concessions: 'Discounts and waivers',
  Adjustments: 'Refunds and changes',
  Banking: 'Bank payments',
  Masters: 'Fee setup',
};

/**
 * The fee report index.
 *
 * The same wall of cards every other module's reports use, drawn by the same
 * component — see `components/shared/report-index.tsx`. Thirty titles that all
 * begin with a fee word are indistinguishable as text, and a sketch of the
 * output is read faster than the title above it.
 *
 * Two cards lead to screens that are not generated tables — the collection
 * dashboard and the category-change register. They are listed because this page
 * is meant to be the whole of fee reporting; a report that exists as a route
 * and not as a card here is a built, working page with no link to it anywhere.
 */
export default async function FeeReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  await requirePage('fees');
  const { q } = await searchParams;

  const groups: ReportIndexGroup[] = REPORT_GROUPS.map((group) => ({
    key: group.toLowerCase(),
    title: GROUP_LABELS[group],
    blurb: GROUP_PRESENTATION[group].blurb,
    tone: GROUP_PRESENTATION[group].tone,
    icon: GROUP_ICONS[group],
    reports: reportsInGroup(group).map((report) => ({
      id: report.slug,
      href: reportHref(report),
      title: report.title,
      description: report.description,
      shape: report.shape,
      source: report.source,
    })),
  }));
  const count = reportIndexTotal(groups);

  return (
    <>
      <FeePageHeader
        title="Fee reports"
        description="Choose a report. The picture on each card shows what it looks like."
        breadcrumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Reports' }]}
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {count} {count === 1 ? 'report' : 'reports'}
          </Badge>
        }
      />

      <ReportIndex groups={groups} search={{ href: "/fees/reports", query: q }} />
    </>
  );
}
