import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { GroupsWorkspace } from './components/GroupsWorkspace';
import { StaffGroupTabs } from './components/StaffGroupTabs';
import { fetchGroupsData } from './services/staffGroupService';

export const metadata: Metadata = { title: 'Staff groups' };

/**
 * Named sets of employees, used wherever a message or a duty goes to more than
 * one person.
 *
 * Filed under Settings → Staff rather than inside the staff module, because a
 * group is a thing a school defines once and then spends the year *using*. It
 * used to exist at both addresses off one set of components, so two screens
 * could disagree about their own chrome; there is one route now, and the staff
 * rail points at it.
 *
 * The page draws its own header and lets the dashboard shell own the padding —
 * the old wrapper repeated `p-6 max-w-7xl mx-auto` and narrowed this one route
 * for no reason, and the title was drawn nowhere at all, so a fresh arrival met
 * a tab strip with nothing above it.
 */
export default async function StaffGroupsSettingsPage() {
  await requirePage('staff');

  const { groups } = await fetchGroupsData();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Staff groups"
        description="Named sets of employees, showing who is in each group and what each group is used for."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Staff', href: '/settings/staff' },
          { label: 'Staff groups' },
        ]}
      />

      <StaffGroupTabs groupCount={groups.length} />
      <GroupsWorkspace initialGroups={groups} />
    </div>
  );
}
