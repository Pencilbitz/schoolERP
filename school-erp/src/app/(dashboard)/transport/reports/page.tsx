import { ArrowUpDown, BarChart3, Bus, CreditCard, Route } from '@/components/icon-set';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import {
  ReportIndex,
  reportIndexTotal,
  type ReportIndexGroup,
} from '@/components/shared/report-index';
import { Badge } from '@/components/ui/badge';
import {
  TRANSPORT_REPORT_CATEGORIES,
  categoryPresentation,
  reportPresentation,
} from '@/features/transport/reports/definitions';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Transport reports' };

const CATEGORY_ICONS: Record<string, typeof BarChart3> = {
  'transport-management': Bus,
  'transport-fee': CreditCard,
  'route-passenger': Route,
  'availing-withdrawal': ArrowUpDown,
};

/**
 * The transport report index, drawn by the component every module's index uses.
 *
 * ── Why it changed ─────────────────────────────────────────────────────────
 * This page was a wall of 130px cards behind a search box and a bookmark star,
 * and it looked like nothing else in the product. Worse, the cards said the
 * same thing twice: twenty titles that all begin with 'Transport' are
 * indistinguishable as text, and the only way to learn which is which was to
 * open all of them.
 *
 * Every card now carries a sketch of what the report actually comes out as —
 * a spreadsheet, a ranked list, a set of fill meters — which is read faster
 * than the title above it, and a provenance line saying what the numbers are
 * built from. That last line is doing real work on the fee reports: a bus fare
 * is derived on every read rather than stored, and a school that knows a
 * figure came from 'each rider's fare against the receipts settling it' can
 * tell whether to trust it.
 *
 * A server component: the catalogue is compiled into the build, so twenty-two
 * cards are one pass of HTML with nothing to fetch.
 */
export default async function TransportReportsPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  await requirePage('transport');

  const groups: ReportIndexGroup[] = TRANSPORT_REPORT_CATEGORIES.map((section) => {
    const presentation = categoryPresentation(section.key);

    return {
      key: section.key,
      title: shortTitle(section.title),
      blurb: presentation.blurb,
      tone: presentation.tone,
      icon: CATEGORY_ICONS[section.key] ?? BarChart3,
      reports: section.reports.map((report) => {
        const { shape, source } = reportPresentation(report.id);
        return {
          id: report.id,
          href: `/transport/reports/${report.id}`,
          title: report.title,
          description: report.description,
          shape,
          source,
        };
      }),
    };
  });

  return (
    <>
      <PageHeader
        title="Transport reports"
        description="Find a report below. To use a different school year, choose it in the side menu."
        breadcrumbs={[{ label: 'Transport Yard', href: '/transport' }, { label: 'Reports' }]}
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {reportIndexTotal(groups)} reports
          </Badge>
        }
      />

      <ReportIndex groups={groups} search={{ href: "/transport/reports", query: (await searchParams).q }} />
    </>
  );
}

/**
 * A heading, without the word every heading already has.
 *
 * The rows are titled 'Transport Management Reports' and 'Transport Fee
 * Reports' — under a page called Transport reports, the first and last words
 * of each are noise, and a jump link is only useful if the word that tells
 * them apart is visible before it wraps.
 *
 * The leading 'Transport' only goes when something is left standing without
 * it: a group cut all the way down to a single generic word is a heading that
 * has stopped saying what it covers.
 */
function shortTitle(title: string): string {
  const withoutSuffix = title.replace(/\s+reports?$/i, '').trim();
  if (withoutSuffix.length === 0) return title;

  const withoutTransport = withoutSuffix.replace(/^transport\s+/i, '').trim();
  const enoughLeft = withoutTransport.split(/\s+/).length > 1;

  return enoughLeft ? withoutTransport : withoutSuffix;
}
