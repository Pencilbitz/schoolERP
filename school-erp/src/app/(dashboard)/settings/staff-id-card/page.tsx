import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { StaffIdCardStartButton } from '@/features/staff/start-buttons';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { getTemplates } from '@/features/templates/queries';
import { TemplatesManager } from '@/features/templates/templates-manager';

export const metadata: Metadata = { title: 'Staff identity card' };

/**
 * The staff card design.
 *
 * One card at 54×86mm, printed a sheet at a time — the same shape as the
 * children's, and a different design: a staff card carries a designation and a
 * department where a child's carries a class and a bus route.
 */
export default async function StaffIdCardTemplatePage() {
  const session = await requirePage('staff');
  const { templates, classes, mappedClasses, numbering, library, schoolName } = await getTemplates('staff_id_card');

  return (
    <>
      <PageHeader
        title="Staff identity card"
        /* A JSX attribute is not a JS string literal: `\u2014` in one prints as
           those six characters, which is what this screen has been showing. */
        description="Design one card. When you print, the cards are arranged on a full sheet of the paper size named in the design, with cut guides. At ID Card size, one card is printed per page. Each design is mapped to the departments it prints for."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Staff', href: '/settings/staff' },
          { label: 'Staff identity card' },
        ]}
      />
      <TemplatesManager
        library={library}
        schoolName={schoolName}
        kind="staff_id_card"
        templates={templates}
        classes={classes}
        mappedClasses={mappedClasses}
        numbering={numbering}
        canEdit={await canEditNow(session, 'staff')}
        createSlot={<StaffIdCardStartButton />}
      />
    </>
  );
}
