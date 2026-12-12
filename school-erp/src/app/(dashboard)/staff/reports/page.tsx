import { BarChart3, BookOpen, Cake, Sliders } from '@/components/icon-set';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import {
  ReportIndex,
  reportIndexTotal,
  type ReportIndexGroup,
} from '@/components/shared/report-index';
import { Badge } from '@/components/ui/badge';
import { requirePage } from '@/lib/auth/session';
import {
  STAFF_REPORT_CATEGORIES,
  categoryPresentation,
  reportPresentation,
} from '@/features/staff/reports/definitions';

export const metadata: Metadata = { title: 'Staff reports' };

const CATEGORY_ICONS: Record<string, typeof BarChart3> = {
  'staff-count': Sliders,
  'staff-events': Cake,
  'staff-teaching': BookOpen,
};

/**
 * The staff report index.
 *
 * The same wall of cards every other module's reports use, drawn by the same
 * component — see `components/shared/report-index.tsx`. Six titles that all
 * begin with 'Staff' are indistinguishable as text, and a sketch of the output
 * is read faster than the title above it.
 *
 * ── What went ─────────────────────────────────────────────────────────────
 * A search box that was never wired to anything. It had no state, no handler
 * and no list to filter — typing in it did nothing at all, which is worse than
 * not offering it, because somebody who types a report name and gets no result
 * concludes the report does not exist. Six reports fit on one screen; the jump
 * links are the navigation this page actually needs.
 */
export default async function StaffReportsPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  // The navigation maps this section to the 'staff' page grant.
  await requirePage('staff', 'view');

  const groups: ReportIndexGroup[] = STAFF_REPORT_CATEGORIES.map((section) => {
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
          href: report.path,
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
        title="Staff reports"
        description="Find a report by name or topic. Each card shows what the report looks like."
        breadcrumbs={[{ label: 'Staff Room', href: '/staff' }, { label: 'Reports' }]}
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {reportIndexTotal(groups)} reports
          </Badge>
        }
      />

      <ReportIndex groups={groups} search={{ href: "/staff/reports", query: (await searchParams).q }} />
    </>
  );
}

/**
 * A heading, without the word every heading already has.
 *
 * Under a page called Staff reports, the leading 'Staff' and the trailing
 * 'Reports' on every group title are noise, and a jump link is only useful if
 * the word that tells it apart is visible before it wraps.
 */
function shortTitle(title: string): string {
  const withoutSuffix = title.replace(/\s+reports?$/i, '').trim();
  if (withoutSuffix.length === 0) return title;

  const withoutStaff = withoutSuffix.replace(/^staff\s+/i, '').trim();
  const enoughLeft = withoutStaff.split(/\s+/).length > 1;

  return enoughLeft ? withoutStaff : withoutSuffix;
}
