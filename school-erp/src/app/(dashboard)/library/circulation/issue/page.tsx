import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { IssueWorkspace } from './issue-workspace';

export const metadata: Metadata = { title: 'Issue book' };

export default async function IssueBookPage() {
  await requirePage('library', 'edit');

  return (
    <>
      <PageHeader
        title="Issue book"
        description="Identify the member, then scan each book to issue."
        breadcrumbs={[
          { label: 'Library', href: '/library/books' },
          { label: 'Circulation', href: '/library/circulation' },
          { label: 'Issue' },
        ]}
      />

      <IssueWorkspace />
    </>
  );
}
