import {
  AlertTriangle,
  BarChart3,
  Cake,
  FileCheck,
  Settings,
  Sliders,
  UserPlus,
} from '@/components/icon-set';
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
  STUDENT_REPORT_CATEGORIES,
  categoryPresentation,
  reportPresentation,
  type StudentReportCategory,
} from '@/features/students/reports/definitions';
import { getDatabaseReportCategoriesAndReports } from '@/features/students/reports/queries';

export const metadata: Metadata = { title: 'Student reports' };

const CATEGORY_ICONS: Record<string, typeof BarChart3> = {
  'student-count': BarChart3,
  'behavior-incidents': AlertTriangle,
  'admission-withdrawal': UserPlus,
  'custom-report': Sliders,
  'birthday-family': Cake,
  documentation: FileCheck,
  'system-management': Settings,
};

/**
 * The student report index.
 *
 * Every card carries a sketch of what the report actually looks like. Fifteen
 * titles that all begin with 'Student' are indistinguishable as text, and the
 * only way to learn which is which used to be opening all of them; a picture of
 * the output is read faster than the title above it, and it is what makes the
 * wall scannable. Drawn by the component every module's index uses —
 * `components/shared/report-index.tsx`.
 *
 * The catalogue is read on the server, in one pass, rather than fetched and
 * paged in the browser: fifteen cards is one screen of HTML, and an infinite
 * scroller over three folders spent a round trip to say there was nothing more
 * to load. If the catalogue tables are empty — a school seeded before they
 * existed — the built-in list stands in, so the page is never blank.
 */
export default async function StudentReportsPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  await requirePage('students');

  const sections = await loadCatalogue();

  const groups: ReportIndexGroup[] = sections.map((section) => {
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
          href: `/students/reports/${report.id}`,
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
        title="Student reports"
        description="Find a report below. To use a different school year, choose it in the side menu."
        breadcrumbs={[{ label: 'Student Hub', href: '/students' }, { label: 'Reports' }]}
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {reportIndexTotal(groups)} reports
          </Badge>
        }
      />

      <ReportIndex groups={groups} search={{ href: "/students/reports", query: (await searchParams).q }} />
    </>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The catalogue, from the database if it has one.
 *
 * A read that throws — the tables missing on an older project — is not worth an
 * error screen when there is a perfectly good list compiled into the build.
 */
async function loadCatalogue(): Promise<StudentReportCategory[]> {
  try {
    const { categories } = await getDatabaseReportCategoriesAndReports('', 100, 0);
    const withReports = (categories as StudentReportCategory[]).filter(
      (category) => category.reports.length > 0,
    );
    if (withReports.length > 0) return withReports;
  } catch {
    // Falls through to the built-in list.
  }
  return STUDENT_REPORT_CATEGORIES;
}

/**
 * A heading, without the word every heading already has.
 *
 * The rows are titled 'Student Count Reports' and 'Student Documentation
 * Reports' — under a page called Student reports, the first and last words of
 * each are noise, and a jump link is only useful if the word that tells them
 * apart is visible before it wraps.
 *
 * The leading 'Student' only goes when something is left standing without it:
 * 'Student Count Reports' cut all the way down reads 'Count', which is a
 * heading that has stopped saying what it counts.
 */
function shortTitle(title: string): string {
  const withoutSuffix = title.replace(/\s+reports?$/i, '').trim();
  if (withoutSuffix.length === 0) return title;

  const withoutStudent = withoutSuffix.replace(/^student\s+/i, '').trim();
  const enoughLeft = withoutStudent.split(/\s+/).length > 1;

  return enoughLeft ? withoutStudent : withoutSuffix;
}
