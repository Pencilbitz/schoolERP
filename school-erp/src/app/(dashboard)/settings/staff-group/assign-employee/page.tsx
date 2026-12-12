import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { AssignEmployeeWorkspace } from '../components/AssignEmployeeWorkspace';
import { StaffGroupTabs } from '../components/StaffGroupTabs';
import { fetchEmployeesWithGroupsData } from '../services/staffGroupService';

export const metadata: Metadata = { title: 'Assign employees to groups' };

/**
 * The other half of the same setting: the groups exist, this is who is in them.
 *
 * Kept as its own route rather than a client tab so each half fetches only what
 * it draws — the group list is a dozen rows, the staff list is the whole roll.
 */
export default async function AssignEmployeeSettingsPage() {
  await requirePage('staff');

  const { staff, groups, departments, designations } = await fetchEmployeesWithGroupsData();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Assign employees"
        description="Add staff to groups, either one at a time or a filtered set all at once."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Staff', href: '/settings/staff' },
          { label: 'Staff groups', href: '/settings/staff-group' },
          { label: 'Assign employees' },
        ]}
      />

      <StaffGroupTabs groupCount={groups.length} />
      <AssignEmployeeWorkspace
        initialStaff={staff}
        groups={groups}
        departments={departments}
        designations={designations}
      />
    </div>
  );
}
