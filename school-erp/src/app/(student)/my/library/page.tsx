import type { Metadata } from 'next';

import { BookOpen } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { requireStudentPage } from '@/lib/auth/student-session';
import { LibraryPortalScreen } from '@/features/library/portal/library-portal-screen';

export const metadata: Metadata = { title: 'My library' };

/**
 * A student's own library — the same screen `/parent/library` renders, pointed
 * at this login's current student row.
 */
export default async function MyLibraryPage() {
  const session = await requireStudentPage('parent_library');

  if (!session.student) {
    return (
      <EmptyState
        icon={BookOpen}
        title="No student is linked to this login"
        description="Sign in with your parent or student account to see library records."
      />
    );
  }

  return <LibraryPortalScreen studentId={session.student.id} schoolId={session.schoolId} />;
}
