import { BarChart3, FileText, Megaphone, Send, Siren } from '@/components/icon-set';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import {
  ReportIndex,
  reportIndexTotal,
  type ReportIndexGroup,
} from '@/components/shared/report-index';
import { Badge } from '@/components/ui/badge';
import {
  COMMUNICATION_REPORT_CATEGORIES,
  categoryPresentation,
  reportPresentation,
} from '@/features/communication/reports/definitions';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Communication reports' };

const CATEGORY_ICONS: Record<string, typeof BarChart3> = {
  campaigns: Megaphone,
  delivery: Send,
  alerts: Siren,
  templates: FileText,
};

/**
 * The communication report index.
 *
 * ── Why this module needed one ─────────────────────────────────────────────
 * Communication was the one module with no reports at all. The dashboard says
 * how much went out this month and the mailbox lists campaigns one at a time,
 * and between them they cannot answer the question a school actually arrives
 * with: a parent says they were never told — was the message sent, was it
 * refused, or was there never a number to send it to? `message_log` has held
 * that answer per recipient since 0115 and nothing had ever read it back out.
 *
 * ── Why it looks like the others ───────────────────────────────────────────
 * Because it IS the others: the index is one shared component now
 * (`components/shared/report-index.tsx`), so the jump row, the
 * sketch-above-title card and the provenance line cannot drift from the student
 * or transport ones by being edited separately. The sorting, paging, PDF, Excel
 * and print all come from the same shell too, rather than being reimplemented
 * per module.
 */
export default async function CommunicationReportsPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  await requirePage('communication');

  const groups: ReportIndexGroup[] = COMMUNICATION_REPORT_CATEGORIES.map((section) => {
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
          href: `/communication/reports/${report.id}`,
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
        title="Communication reports"
        description="Find a report by name or topic. Each card shows what records the report uses."
        breadcrumbs={[{ label: 'SMS & Notices', href: '/communication' }, { label: 'Reports' }]}
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {reportIndexTotal(groups)} reports
          </Badge>
        }
      />

      <ReportIndex groups={groups} search={{ href: "/communication/reports", query: (await searchParams).q }} />
    </>
  );
}

/**
 * A heading, without the word every heading already has.
 *
 * Under a page called Communication reports, the trailing 'Reports' on each
 * group title is noise, and a jump link is only useful if the words that tell
 * them apart are visible before it wraps.
 */
function shortTitle(title: string): string {
  const withoutSuffix = title.replace(/\s+reports?$/i, '').trim();
  return withoutSuffix.length > 0 ? withoutSuffix : title;
}
