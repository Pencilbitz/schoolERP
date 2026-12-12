import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { LetterStartButton } from '@/features/students/letter-start-button';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { getTemplates } from '@/features/templates/queries';
import { TemplatesManager } from '@/features/templates/templates-manager';

export const metadata: Metadata = { title: 'Letter templates' };

export default async function LetterTemplatesPage() {
  const session = await requirePage('student_letters');
  const { templates, classes, mappedClasses, numbering, library, schoolName } = await getTemplates('letter');

  return (
    <>
      <PageHeader
        title="Letter templates"
        description="Transfer certificates, bonafide letters and any other document you issue to students."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Letter templates' }]}
      />
      <TemplatesManager
        library={library}
        schoolName={schoolName}
        kind="letter"
        templates={templates}
        classes={classes}
        mappedClasses={mappedClasses}
        numbering={numbering}
        /*
         * Viewing answers to `student_letters`; changing a design answers to
         * `admission_forms`, because that is what every action behind this
         * screen asks for — the crud, the designer's Save, the class mapping
         * and Delete all resolve through PAGE_FOR_KIND, and letters resolve
         * there to `admission_forms`. Asking `student_letters` here drew the
         * whole edit row for an office clerk who was then refused by every
         * button in it, the new "Start from a design" included.
         */
        canEdit={await canEditNow(session, 'admission_forms')}
        createSlot={<LetterStartButton />}
      />
    </>
  );
}
