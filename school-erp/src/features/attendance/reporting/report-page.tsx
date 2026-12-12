import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { canExport } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { attendanceGroupTitle, findAttendanceReport } from './definitions';
import { getAttendanceFilterOptions } from './queries';
import { AttendanceReportDetailView } from './report-detail-view';

/**
 * One attendance report, in the shell every attendance report shares.
 *
 * Each report is its own route rather than a `[reportId]` one — the catalogue
 * is compiled rather than read from a table, so the paths have always been
 * real — but there is no reason for sixteen copies of the header, the
 * permission check and the filter-options read. They call this instead.
 *
 * The breadcrumb names the group the report is filed under, taken from the
 * catalogue rather than retyped: the three hand-written pages this replaces
 * each carried their own trail, and each named the group differently.
 *
 * ── Which grant each report is checked against ─────────────────────────────
 * The staff-side reports are gated on `staff`, not `attendance`. When a
 * teacher arrived is a staff record, and the class teacher who marks the
 * children's register has no business reading the staffroom's arrival times —
 * the same split the sidebar already makes.
 */
export async function AttendanceReportPage({ reportId }: { reportId: string }) {
  const report = findAttendanceReport(reportId);
  if (!report) notFound();

  const session = await requirePage(report.staffScoped ? 'staff' : 'attendance');

  const filterOptions = await getAttendanceFilterOptions();
  const group = attendanceGroupTitle(report);
  const mayExport = canExport(
    { role: session.role, permissions: session.permissions },
    report.staffScoped ? 'staff' : 'attendance',
  );

  return (
    <>
      <PageHeader
        title={report.title}
        description={report.description}
        breadcrumbs={[
          { label: 'Attendance Register', href: '/attendance' },
          { label: 'Reports', href: '/attendance/reports' },
          ...(group ? [{ label: group }] : []),
          { label: report.title },
        ]}
      />

      <div className="mt-6">
        <AttendanceReportDetailView
          reportId={report.id}
          filterOptions={filterOptions}
          title={report.title}
          mayExport={mayExport}
          schoolName={session.school?.name ?? undefined}
        />
      </div>
    </>
  );
}
