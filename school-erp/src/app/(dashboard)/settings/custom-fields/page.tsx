import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { CustomFieldsWorkbench } from '@/features/custom-fields/custom-fields-workbench';
import { getCustomFieldCatalog } from '@/features/custom-fields/queries';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Custom fields' };

export default async function CustomFieldsPage({
  searchParams,
}: {
  searchParams: Promise<{ stakeholder?: string; form?: string }>;
}) {
  const session = await requirePage('settings');
  const [catalog, filters] = await Promise.all([getCustomFieldCatalog(), searchParams]);

  return (
    <>
      <PageHeader
        title="Custom fields"
        description="Write a question for your school forms. Choose who it is about. Pick the forms that use it. The same answer shows on each of those forms."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Custom fields' }]}
      />

      {/* The retired per-entity routes redirect here carrying their filter, so
          an old bookmark to "Staff fields" still opens on staff fields. */}
      <CustomFieldsWorkbench
        catalog={catalog}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'settings')}
        initialStakeholder={filters.stakeholder}
        initialForm={filters.form}
      />
    </>
  );
}
