import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { TcStartButton } from '@/features/students/tc-start-button';
import { getTemplates } from '@/features/templates/queries';
import { TemplatesManager } from '@/features/templates/templates-manager';
import { canEditNow, requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Transfer certificate' };

/**
 * The transfer certificate design.
 *
 * ── Why this sits under admission_forms and not students ────────────────────
 * Designing a document and issuing one are different acts. The people who lay
 * out a school's letters and admission forms are the people who lay out its
 * TC; the people who issue one are the office. So the designer follows the
 * other templates, and issuing is gated on `students`.
 */
export default async function TransferCertificatePage() {
  const session = await requirePage('admission_forms');
  const { templates, classes, mappedClasses, numbering, library, schoolName } = await getTemplates('transfer_certificate');

  return (
    <>
      <PageHeader
        title="Transfer Certificate"
        description="Create a transfer certificate design before issuing a certificate for a student moving to another school."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Transfer certificate' },
        ]}
      />

      <TemplatesManager
        library={library}
        schoolName={schoolName}
        kind="transfer_certificate"
        templates={templates}
        classes={classes}
        mappedClasses={mappedClasses}
        numbering={numbering}
        canEdit={await canEditNow(session, 'admission_forms')}
        createSlot={<TcStartButton />}
      />
    </>
  );
}
