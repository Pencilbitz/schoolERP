import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { ALERT_MODULE_LABELS, alertModules } from '@/features/communication/alert-catalogue';
import { findCommunicationReport } from '@/features/communication/reports/definitions';
import { CommunicationReportDetailView } from '@/features/communication/reports/report-detail-view';
import { requirePage } from '@/lib/auth/session';

interface Props {
  params: Promise<{ reportId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { reportId } = await params;
  return { title: findCommunicationReport(reportId)?.title ?? 'Communication report' };
}

/**
 * One report, in the shell every report shares.
 *
 * The header names the report rather than the module: a breadcrumb reading
 * 'Communication / Reports / failure-reasons' tells the reader the slug, which
 * they already have in the address bar, and never tells them what the report is
 * called.
 *
 * An unknown id is NOT a 404. The catalogue is a moving list and the numbered
 * codes get written down, so a stale link lands on a page that says so and
 * offers the index — which is more use than the browser's own error.
 */
export default async function CommunicationReportDetailPage({ params }: Props) {
  const session = await requirePage('communication');
  const { reportId } = await params;

  const report = findCommunicationReport(reportId);
  const title = report?.title ?? 'Communication report';

  // The alert modules, named once here rather than duplicated in the client:
  // the catalogue is a server module and its labels are the same ones the
  // Automatic alerts screen uses.
  const modules = alertModules().map((module) => ({
    value: module,
    label: ALERT_MODULE_LABELS[module].label,
  }));

  return (
    <>
      <PageHeader
        title={title}
        description={report?.description ?? 'Pick a report from the index.'}
        breadcrumbs={[
          { label: 'Communication', href: '/communication' },
          { label: 'Reports', href: '/communication/reports' },
          { label: title },
        ]}
      />

      <CommunicationReportDetailView
        // The canonical key, so a page reached by its numbered code ('2.3')
        // asks the API for the same report the cards link to.
        reportId={report?.id ?? reportId}
        title={title}
        modules={modules}
        schoolName={session.school?.name ?? undefined}
      />
    </>
  );
}
