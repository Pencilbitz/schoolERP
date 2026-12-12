import { PageHeader } from '@/components/shared/page-header';
import { getSession, requirePage } from '@/lib/auth/session';
import {
  STAFF_REPORT_CATEGORIES,
  findStaffReport,
  type StaffReportItem,
} from './definitions';
import { getStaffReportFilterOptions } from './queries';
import { StaffReportDetailView } from './report-detail-view';
import { StaffCustomReportView } from './staff-custom-report-view';

/**
 * One staff report, in the shell every staff report shares.
 *
 * Each report is its own route rather than a `[reportId]` one — the catalogue
 * is compiled rather than read from a table, so the paths have always been
 * real — but there is no reason for six copies of the header, the permission
 * check and the filter-options read. They call this instead.
 *
 * The breadcrumb names the group the report is filed under, taken from the
 * catalogue rather than retyped: three of the six pages carried a hand-written
 * trail, and two of those named the wrong group. 'Classroom Resource
 * Consumption' sat under 'Staff Events and Documentation Reports' in its own
 * breadcrumb and under 'Teaching and Resource Reports' on the index.
 */
export async function StaffReportPage({ reportId }: { reportId: string }) {
  // The navigation maps this section to the 'staff' page grant.
  await requirePage('staff', 'view');
  const session = await getSession();

  const report = findStaffReport(reportId);
  const title = report?.title ?? 'Staff report';
  const group = report ? groupTitle(report) : undefined;

  const filterOptions = await getStaffReportFilterOptions(session?.schoolId ?? '');

  return (
    <>
      <PageHeader
        title={title}
        description={report?.description}
        breadcrumbs={[
          { label: 'Staff Room', href: '/staff' },
          { label: 'Reports', href: '/staff/reports' },
          ...(group ? [{ label: group }] : []),
          { label: title },
        ]}
      />

      {reportId === 'custom-report' ? (
        <StaffCustomReportView filterOptions={filterOptions} title={title} />
      ) : (
        <StaffReportDetailView
          reportId={reportId}
          filterOptions={filterOptions}
          title={title}
          schoolName={session?.school?.name ?? undefined}
        />
      )}
    </>
  );
}

/** The group a report is filed under, for the breadcrumb. */
function groupTitle(report: StaffReportItem): string | undefined {
  return STAFF_REPORT_CATEGORIES.find((category) => category.key === report.categoryKey)?.title;
}
