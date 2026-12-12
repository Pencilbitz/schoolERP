import { BarChart3, ShieldCheck, TriangleAlert, Users } from '@/components/icon-set';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import {
  ReportIndex,
  reportIndexTotal,
  type ReportIndexGroup,
} from '@/components/shared/report-index';
import { Badge } from '@/components/ui/badge';
import { can } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import {
  ATTENDANCE_REPORT_CATEGORIES,
  categoryPresentation,
  reportPresentation,
} from '@/features/attendance/reporting/definitions';

export const metadata: Metadata = { title: 'Attendance reports' };

const CATEGORY_ICONS: Record<string, typeof BarChart3> = {
  overview: BarChart3,
  exceptions: TriangleAlert,
  register: ShieldCheck,
  staff: Users,
};

/**
 * The attendance report index.
 *
 * The same wall of cards every other module's reports use, drawn by the same
 * component — see `components/shared/report-index.tsx`. A dozen titles that all
 * begin with 'Attendance' are indistinguishable as text, and a sketch of the
 * output is read faster than the title above it.
 *
 * ── What went ─────────────────────────────────────────────────────────────
 * A flat grid of six cards, two of which existed only to say the report was
 * not available — a Shift report with no shift roster behind it, and an RFID
 * report for terminals that match by PIN. Neither has been resurrected: a card
 * whose whole content is an apology takes up the space a real report could
 * have had. What replaced them is sixteen reports that all actually run.
 *
 * The staff-side reports are shown only to a login that may read staff
 * records. Rendering them for a class teacher would advertise a screen that
 * redirects the moment it is clicked.
 */
export default async function AttendanceReportsHubPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const session = await requirePage('attendance');
  const maySeeStaff = can({ role: session.role, permissions: session.permissions }, 'staff');

  const groups: ReportIndexGroup[] = ATTENDANCE_REPORT_CATEGORIES.map((section) => {
    const presentation = categoryPresentation(section.key);

    return {
      key: section.key,
      title: shortTitle(section.title),
      blurb: presentation.blurb,
      tone: presentation.tone,
      icon: CATEGORY_ICONS[section.key] ?? BarChart3,
      reports: section.reports
        .filter((report) => maySeeStaff || !report.staffScoped)
        .map((report) => {
          const { shape, source } = reportPresentation(report.id);
          return {
            id: report.id,
            href: report.path,
            title: report.title,
            description: report.description,
            shape,
            source,
            external: report.external,
          };
        }),
    };
  });

  return (
    <>
      <PageHeader
        title="Attendance reports"
        description="Find a report by name or topic. Each card shows what the report looks like."
        breadcrumbs={[{ label: 'Attendance Register', href: '/attendance' }, { label: 'Reports' }]}
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {reportIndexTotal(groups)} reports
          </Badge>
        }
      />

      <ReportIndex groups={groups} search={{ href: "/attendance/reports", query: (await searchParams).q }} />
    </>
  );
}

/**
 * A heading, without the word every heading already has.
 *
 * Under a page called Attendance reports, the trailing 'Reports' on every
 * group title is noise, and a jump link is only useful if the word that tells
 * it apart is visible before it wraps. The word only goes when something is
 * left standing without it.
 */
function shortTitle(title: string): string {
  const withoutSuffix = title.replace(/\s+reports?$/i, '').trim();
  if (withoutSuffix.length === 0) return title;

  const withoutAttendance = withoutSuffix.replace(/^attendance\s+/i, '').trim();
  const enoughLeft = withoutAttendance.split(/\s+/).length > 1;

  return enoughLeft ? withoutAttendance : withoutSuffix;
}
