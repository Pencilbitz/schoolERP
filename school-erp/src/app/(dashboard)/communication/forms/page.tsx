import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { can, canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { FormsList, type FormListItem } from './forms-list';

export const metadata: Metadata = { title: 'Forms' };

/**
 * Every form this school has asked its families.
 *
 * Counts come from `parent_form_counts` in one round trip rather than three
 * queries per row — a school with twenty forms would otherwise open this page
 * with sixty selects behind it.
 */
export default async function ParentFormsPage() {
  const session = await requirePage('communication');
  const supabase = await createClient();

  const { data: forms } = await supabase
    .from('parent_forms')
    .select('*')
    .order('created_at', { ascending: false });

  const ids = (forms ?? []).map((form) => form.id);
  const { data: counts } = ids.length
    ? await supabase.rpc('parent_form_counts', { p_form_ids: ids })
    : { data: [] as { form_id: string; issued: number; submitted: number; drafted: number }[] };

  const countById = new Map((counts ?? []).map((row) => [row.form_id, row]));

  const items: FormListItem[] = (forms ?? []).map((form) => ({
    ...form,
    issued: countById.get(form.id)?.issued ?? 0,
    submitted: countById.get(form.id)?.submitted ?? 0,
    drafted: countById.get(form.id)?.drafted ?? 0,
  }));

  const ctx = { role: session.role, permissions: session.permissions };

  return (
    <>
      <PageHeader
        title="Forms"
        description="Send forms to families in the parent app or website. Ask for consent, details or documents. Each reply and file is saved under the child&apos;s admission number."
        breadcrumbs={[{ label: 'Communication', href: '/communication' }, { label: 'Forms' }]}
      />

      <FormsList
        forms={items}
        canEdit={canEdit(ctx, 'communication')}
        canExport={can(ctx, 'communication', 'export')}
      />
    </>
  );
}
