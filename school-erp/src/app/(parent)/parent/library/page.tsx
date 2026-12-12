import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requireParentPage } from '@/lib/auth/parent-session';
import { PreviewNotice } from '@/features/parents/portal-states';
import { LibraryPortalScreen } from '@/features/library/portal/library-portal-screen';
import { fullName } from '@/lib/format';

export const metadata: Metadata = { title: 'Library' };

/**
 * The child's library — borrowed books, due dates, reservations, fines and
 * reading history, plus digital resources shared with the class.
 *
 * No "is this mine" filtering here: `library_portal_summary()` (0217) takes the
 * child id and returns nothing unless the child is one this login may see,
 * exactly as `/parent/results` trusts `my_child_results`.
 */
export default async function ParentLibraryPage() {
  const session = await requireParentPage('parent_library');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader title="Library" description="See books you borrowed, when to return them and any fines. See books you asked to hold." />
        <PreviewNotice what="the library" />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Library"
        description="See books you borrowed, when to return them and any fines. You can also see past books and books you asked to hold."
      />
      <LibraryPortalScreen
        studentId={child.id}
        schoolId={session.schoolId}
        academicYearId={session.activeYear?.id ?? null}
        childLabel={fullName(child.first_name, child.last_name)}
      />
    </>
  );
}
