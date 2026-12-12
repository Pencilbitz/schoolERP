import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { MembersList } from './members-list';

export const metadata: Metadata = { title: 'Members' };

export default async function MembersPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const [{ data: members }, { data: membershipTypes }] = await Promise.all([
    supabase
      .from('vw_library_members')
      .select('*')
      .eq('school_id', session.schoolId)
      .order('display_name'),
    supabase
      .from('library_membership_types')
      .select('id, name')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('name'),
  ]);

  return (
    <>
      <PageHeader
        title="Members"
        description="Students and staff enrolled in the library, with their membership type and status."
        breadcrumbs={[{ label: 'Library', href: '/library/books' }, { label: 'Members' }]}
      />

      <MembersList
        members={members ?? []}
        membershipTypes={membershipTypes ?? []}
        canEdit={await canEditNow(session, 'library')}
      />
    </>
  );
}
