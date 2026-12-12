import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { getStaffFormOptions } from '@/features/staff/queries';
import { StaffForm } from '@/features/staff/staff-form';

export const metadata: Metadata = { title: 'Add staff' };

export default async function NewStaffPage() {
  await requirePage('staff', 'edit');
  const options = await getStaffFormOptions();

  return (
    <>
      <PageHeader
        title="Add staff member"
        description="Add the staff member’s work details here. To give them a login, open Settings → User accounts."
        breadcrumbs={[{ label: 'Staff Room', href: '/staff' }, { label: 'Add staff' }]}
      />
      <StaffForm staff={null} canEdit {...options} />
    </>
  );
}
