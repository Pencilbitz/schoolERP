import type { Metadata } from 'next';

import { BookOpenCheck, ClipboardList, Globe, Users, BadgeCheck } from '@/components/icons';
import { MenuGrid } from '@/components/shared/menu-grid';
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Form fields' };

/**
 * The hub. One entry per form, because a form is the unit a school actually
 * thinks about — "what do we ask on the online admission form" is a question
 * with an answer, where "what do we ask about students" is not: the same person
 * is asked different things at enquiry, at application and once enrolled.
 */
const FORMS = [
  {
    href: '/settings/form-fields/enquiry',
    title: 'Enquiry form',
    description: 'First contact at the counter. Asked of everyone who walks in.',
    icon: ClipboardList,
    tone: 'info' as const,
  },
  {
    href: '/settings/form-fields/application',
    title: 'Admission application',
    description:
      'The full application. A field required here becomes required exactly when an enquiry becomes an application.',
    icon: BookOpenCheck,
    tone: 'primary' as const,
  },
  {
    href: '/settings/form-fields/portal',
    title: 'Online admission form',
    description: 'The public form a parent fills in from the link you post. Ask the minimum.',
    icon: Globe,
    tone: 'warning' as const,
  },
  {
    href: '/settings/form-fields/student',
    title: 'Student record',
    description: 'The enrolled student’s own record, after admission is confirmed.',
    icon: Users,
    tone: 'success' as const,
  },
  {
    href: '/settings/form-fields/staff',
    title: 'Staff record',
    description: 'The employee record.',
    icon: BadgeCheck,
    tone: 'neutral' as const,
  },
];

export default async function FormFieldsHubPage() {
  await requirePage('settings');

  return (
    <>
      <PageHeader
        title="Form fields"
        description="Choose a form to arrange what it asks: which fields appear, under which headings, in what order, and which are compulsory. Default fields and your own custom fields are arranged together."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Form fields' }]}
      />

      {/* `aurora` is the field the glass tiles refract — see the settings hub. */}
      <div className="aurora">
        <MenuGrid items={FORMS} variant="compact" />
      </div>
    </>
  );
}
