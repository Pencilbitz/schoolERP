import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { loadMemberFormLookups } from '@/features/library/member-form-data';
import { requirePage } from '@/lib/auth/session';
import { MemberForm } from '../member-form';

export const metadata: Metadata = { title: 'Add member' };

export default async function NewMemberPage() {
  const session = await requirePage('library', 'edit');
  const lookups = await loadMemberFormLookups(session.schoolId);

  return (
    <>
      <PageHeader
        title="Add member"
        breadcrumbs={[
          { label: 'Library', href: '/library/books' },
          { label: 'Members', href: '/library/members' },
          { label: 'Add member' },
        ]}
      />

      <MemberForm lookups={lookups} />
    </>
  );
}
