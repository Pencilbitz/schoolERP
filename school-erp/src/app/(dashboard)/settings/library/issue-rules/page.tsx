import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { IssueRulesForm } from './issue-rules-form';

export const metadata: Metadata = { title: 'Issue rules' };

export default async function LibraryIssueRulesPage() {
  const session = await requirePage('library');
  const supabase = await createClient();
  const { data: rules } = await supabase
    .from('library_issue_rules')
    .select('*')
    .eq('school_id', session.schoolId)
    .maybeSingle();

  return (
    <>
      <PageHeader
        title="Issue rules"
        description="The school-wide defaults a membership type falls back to when it has not set its own."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Issue rules' }]}
      />

      <IssueRulesForm rules={rules ?? null} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
