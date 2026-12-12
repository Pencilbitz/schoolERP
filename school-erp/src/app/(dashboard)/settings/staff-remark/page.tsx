import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { fetchStaffRemarkCategories } from '../../staff/remarks/services/staffRemarkService';
import { RemarkCategoriesWorkspace } from './components/RemarkCategoriesWorkspace';

export const metadata: Metadata = { title: 'Remark categories' };

/**
 * The categories a staff remark is filed under.
 *
 * The page used to wrap itself in `p-6 max-w-7xl mx-auto` on top of the padding
 * and the wider `max-w-[100rem]` the dashboard shell already applies, so this
 * one screen sat narrower and further from the rail than every page beside it,
 * and it drew its own heading rather than the shared one. Both are the shell's
 * job now.
 */
export default async function SettingsStaffRemarksPage() {
  const categories = await fetchStaffRemarkCategories();

  return (
    <>
      <PageHeader
        title="Remark categories"
        description="What a staff remark can be filed under, such as conduct, punctuality, leadership, and anything else your school records."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Staff', href: '/settings/staff' },
          { label: 'Remark categories' },
        ]}
      />

      <RemarkCategoriesWorkspace initialCategories={categories} />
    </>
  );
}
