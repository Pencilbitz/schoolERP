import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { getCustomFieldsForForm } from '@/features/custom-fields/queries';
import { findStudentReport } from '@/features/students/reports/definitions';
import {
  getStudentReportByReportKey,
  getStudentReportFilterOptions,
} from '@/features/students/reports/queries';
import { ReportDetailView } from '@/features/students/reports/report-detail-view';
import { StudentCustomReportView } from '@/features/students/reports/student-custom-report-view';

interface Props {
  params: Promise<{ reportId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { reportId } = await params;
  const meta = await describe(reportId);
  return { title: meta.title };
}

/**
 * One report, in the shell every report shares.
 *
 * The header names the report rather than the module: a breadcrumb reading
 * 'Students / Reports / class-wise-count-report' told the reader the slug,
 * which they already had in the address bar, and never told them what the
 * report was called.
 */
export default async function StudentReportDetailPage({ params }: Props) {
  const session = await requirePage('students');
  const { reportId } = await params;

  const meta = await describe(reportId);
  const isCustomReport = reportId === 'student-custom-report' || reportId === '4.2';

  // The column picker offers the school's own questions alongside the shipped
  // columns, so this is read for that report and skipped for every other one.
  const [filterOptions, customFields] = await Promise.all([
    getStudentReportFilterOptions(),
    isCustomReport ? getCustomFieldsForForm(['student']) : Promise.resolve([]),
  ]);

  return (
    <>
      <PageHeader
        title={meta.title}
        description={meta.description}
        breadcrumbs={[
          { label: 'Student Hub', href: '/students' },
          { label: 'Reports', href: '/students/reports' },
          { label: meta.title },
        ]}
      />
      {isCustomReport ? (
        <StudentCustomReportView
          filterOptions={filterOptions}
          customFields={customFields}
          schoolName={session.school?.name ?? undefined}
        />
      ) : (
        <ReportDetailView
          reportId={reportId}
          filterOptions={filterOptions}
          title={meta.title}
          description={meta.description}
          schoolName={session.school?.name ?? undefined}
        />
      )}
    </>
  );
}

/**
 * What this report is called, from the catalogue table if it has a row there
 * and from the built-in list if it does not. A read that throws — the table
 * missing on an older project — is not worth an error screen when the report
 * itself renders perfectly well.
 */
async function describe(reportId: string): Promise<{ title: string; description: string }> {
  try {
    const row = await getStudentReportByReportKey(reportId);
    if (row?.title) {
      return { title: row.title, description: row.description ?? '' };
    }
  } catch {
    // Falls through to the built-in list.
  }

  const known = findStudentReport(reportId);
  return {
    title: known?.title ?? 'Student report',
    description: known?.description ?? 'Detailed view and export options for this report.',
  };
}
