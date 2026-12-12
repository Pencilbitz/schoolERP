import { BarChart3, ClipboardCheck, IndianRupee, ShieldCheck } from '@/components/icon-set';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import {
  ReportIndex,
  reportIndexTotal,
  type ReportIndexGroup,
} from '@/components/shared/report-index';
import type { ReportTone } from '@/components/shared/report-thumbnail';
import { Badge } from '@/components/ui/badge';
import { canView } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import {
  ADMISSION_REPORTS,
  REPORT_GROUPS,
  type ReportGroup,
} from '@/features/admission/reports/definitions';

export const metadata: Metadata = { title: 'Admission reports' };

const GROUP_ICONS: Record<ReportGroup, typeof BarChart3> = {
  Pipeline: BarChart3,
  Assessment: ClipboardCheck,
  Money: IndianRupee,
  Governance: ShieldCheck,
};

const GROUP_BLURBS: Record<ReportGroup, string> = {
  Pipeline: 'Who applied, how far they got, and who finally joined.',
  Assessment: 'Papers handed in, and marks scored.',
  Money: 'Application fees taken, and the ones cancelled.',
  Governance: 'What was deleted, by whom, and why.',
};

/** The design token each group's sketch is drawn in. */
const GROUP_TONES: Record<ReportGroup, ReportTone> = {
  Pipeline: 'primary',
  Assessment: 'info',
  Money: 'success',
  Governance: 'warning',
};

/**
 * The admission report index.
 *
 * Every card carries a sketch of what the report actually looks like. Eighteen
 * titles of one or two words each — 'Detailed', 'Custom', 'Summary' — are
 * indistinguishable as text, and the only way to learn which is which used to
 * be opening all of them; a picture of the output is read faster than the title
 * above it, and it is what makes the wall scannable. Drawn by the component
 * every module's index uses — `components/shared/report-index.tsx`.
 *
 * Reports a user cannot open are not listed — the money reports carry their own
 * grant, and showing a registrar a link that redirects is worse than showing
 * them nothing. A report that cannot be built is listed and says why: a blank
 * screen because the feature is missing looks exactly like a blank screen
 * because nobody applied this week, and those need different responses.
 */
export default async function AdmissionReportsPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const session = await requirePage('admissions');
  const ctx = { role: session.role, permissions: session.permissions };

  const allowed = ADMISSION_REPORTS.filter((report) => canView(ctx, report.page));

  const groups: ReportIndexGroup[] = REPORT_GROUPS.map((group) => ({
    key: group.toLowerCase(),
    title: group,
    blurb: GROUP_BLURBS[group],
    tone: GROUP_TONES[group],
    icon: GROUP_ICONS[group],
    reports: allowed
      .filter((report) => report.group === group)
      .map((report) => ({
        id: report.slug,
        href: `/admission/reports/${report.slug}`,
        title: report.title,
        description: report.description,
        shape: report.shape,
        source: report.source,
        unavailable: report.unavailable,
      })),
  }));

  return (
    <>
      <PageHeader
        title="Admission reports"
        description="Find a report below. To use a different school year, choose it in the side menu."
        breadcrumbs={[{ label: 'Admission Desk', href: '/admission' }, { label: 'Reports' }]}
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {reportIndexTotal(groups)} reports
          </Badge>
        }
      />

      <ReportIndex groups={groups} search={{ href: "/admission/reports", query: (await searchParams).q }} />
    </>
  );
}
