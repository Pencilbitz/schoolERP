import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { StaffLetterStartButton } from '@/features/staff/start-buttons';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { getTemplates } from '@/features/templates/queries';
import { TemplatesManager } from '@/features/templates/templates-manager';

export const metadata: Metadata = { title: 'Staff letters' };

/**
 * The designs a school issues to its own people.
 *
 * A separate kind from the children's letters, and therefore a separate screen:
 * an experience certificate and a bonafide share almost no tokens, and one list
 * holding both would be twice as long as either picker needs, with half of it
 * inapplicable to whoever is reading it. See 0088.
 */
export default async function StaffLetterTemplatesPage() {
  const session = await requirePage('staff');
  const { templates, classes, mappedClasses, numbering, library, schoolName } = await getTemplates('staff_letter');

  return (
    <>
      <PageHeader
        title="Staff letters"
        description="Experience, salary and relieving certificates, and anything else the school issues to a member of staff."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Staff', href: '/settings/staff' },
          { label: 'Staff letters' },
        ]}
      />
      <TemplatesManager
        library={library}
        schoolName={schoolName}
        kind="staff_letter"
        templates={templates}
        classes={classes}
        mappedClasses={mappedClasses}
        numbering={numbering}
        canEdit={await canEditNow(session, 'staff')}
        createSlot={<StaffLetterStartButton />}
      />
    </>
  );
}
