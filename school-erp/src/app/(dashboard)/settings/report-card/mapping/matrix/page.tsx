import { CalendarClock } from '@/components/icons';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { loadReportCardMapping } from '@/features/templates/report-card-mapping';
import { ReportCardMappingScreen } from '@/features/templates/report-card-mapping-screen';
import { canEditNow, requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Report card matrix' };

/**
 * The complete assessment × class matrix.
 *
 * ── Why it moved off /mapping ─────────────────────────────────────────────
 * It is the audit, not the answer. A school with twenty assessments and twenty
 * classes reads four hundred cells here to learn one thing — is anything going
 * to print nothing — and that one thing is now the board at `/mapping`. This
 * page is what the board links to when the answer is "yes, and I need to see
 * exactly where": every cell, every reason, and the dialog that fixes it.
 *
 * Nothing about it changed. Same loader, same screen, same grant.
 */
export default async function ReportCardMatrixPage() {
  const session = await requirePage('admission_forms');
  const mapping = await loadReportCardMapping();

  if (!mapping.ready) {
    return (
      <>
        <PageHeader title="Report card matrix" />
        <EmptyState
          icon={CalendarClock}
          title="Create an academic session first"
          description="A report card is chosen for each assessment, and an assessment belongs to an academic year."
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Report card matrix"
        description={`Every assessment in ${mapping.sessionName}, the card it resolves to for each class, and why that one won.`}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Report card', href: '/settings/report-card' },
          { label: 'Mapping', href: '/settings/report-card/mapping' },
          { label: 'Matrix' },
        ]}
      />

      <ReportCardMappingScreen
        sessionName={mapping.sessionName}
        rows={mapping.rows}
        cards={mapping.cards}
        terms={mapping.terms}
        classes={mapping.classes}
        unmappedAssessments={mapping.unmappedAssessments}
        canEdit={await canEditNow(session, 'admission_forms')}
      />
    </>
  );
}
