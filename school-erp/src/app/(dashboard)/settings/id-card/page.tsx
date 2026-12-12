import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { IdCardStartButton } from '@/features/students/id-card-start-button';
import { getTemplates } from '@/features/templates/queries';
import { TemplatesManager } from '@/features/templates/templates-manager';
import { canEditNow, requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Identity card' };

/**
 * The identity card design.
 *
 * One card at 54×86mm. Printing lays as many as fit onto an A4 sheet with cut
 * guides — see `id-card-print.ts` for why there is no card-sized page.
 */
export default async function IdCardTemplatePage() {
  const session = await requirePage('admission_forms');
  const { templates, classes, mappedClasses, numbering, library, schoolName } = await getTemplates('id_card');

  return (
    <>
      <PageHeader
        title="Identity Card"
        /* A JSX attribute is not a JS string literal, so `\u2014` printed here
           as those six characters rather than as a dash. */
        description="Design one card. When you print, the cards are arranged on a full sheet of the paper size named in the design, with cut guides. At ID Card size, one card is printed per page."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Identity card' }]}
      />

      <TemplatesManager
        library={library}
        schoolName={schoolName}
        kind="id_card"
        templates={templates}
        classes={classes}
        mappedClasses={mappedClasses}
        numbering={numbering}
        canEdit={await canEditNow(session, 'admission_forms')}
        createSlot={<IdCardStartButton />}
      />
    </>
  );
}
