import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { MergeFieldsManager } from './merge-fields-manager';

export const metadata: Metadata = { title: 'Template variables' };

export default async function TemplateVariablesPage() {
  // School setup, not admissions (0242). These placeholders are printed by every
  // design this school has — letters, receipts, certificates, staff letters —
  // and the row-level rules on the table were moved to the same grant, so the
  // screen and the data agree about who may open it.
  const session = await requirePage('settings');
  const supabase = await createClient();

  const [{ data: mergeFields }, { data: customFields }] = await Promise.all([
    supabase
      .from('template_merge_fields')
      .select('*')
      .order('category')
      .order('sort_order')
      .order('label'),
    supabase
      .from('custom_field_definitions')
      .select('field_key, label, stakeholders')
      .eq('is_active', true)
      .order('label'),
  ]);

  return (
    <>
      <PageHeader
        title="Template variables"
        description="See the print codes you can use on letters, receipts, certificates and forms. When you print, SchoolRadar replaces each code with the correct detail."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Template variables' }]}
      />

      <MergeFieldsManager
        mergeFields={mergeFields ?? []}
        customFields={customFields ?? []}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'settings')}
      />
    </>
  );
}
