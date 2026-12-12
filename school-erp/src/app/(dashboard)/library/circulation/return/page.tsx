import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { ReturnWorkspace } from './return-workspace';

export const metadata: Metadata = { title: 'Return book' };

export default async function ReturnBookPage() {
  await requirePage('library', 'edit');

  return (
    <>
      <PageHeader
        title="Return book"
        description="Scan the copy being returned."
        breadcrumbs={[
          { label: 'Library', href: '/library/books' },
          { label: 'Circulation', href: '/library/circulation' },
          { label: 'Return' },
        ]}
      />

      <ReturnWorkspace />
    </>
  );
}
