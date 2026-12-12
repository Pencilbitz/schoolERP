import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { MembershipTypesManager } from './membership-types-manager';

export const metadata: Metadata = { title: 'Membership types' };

export default async function LibraryMembershipTypesPage() {
  const session = await requirePage('library');
  const supabase = await createClient();
  const { data: types } = await supabase
    .from('library_membership_types')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('name');

  return (
    <>
      <PageHeader
        title="Membership types"
        description="Book limits, loan period and renewal rules for each member category, such as Student, Teacher and Staff."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Membership types' }]}
      />

      <MembershipTypesManager types={types ?? []} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
