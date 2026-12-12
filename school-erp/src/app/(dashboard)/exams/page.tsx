import { CalendarClock } from '@/components/icons';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { ExamManager } from '@/features/exams/exam-manager';
import { loadExamSession } from '@/features/exams/session-tree';
import { canApprove } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Examinations' };

/**
 * The exams of one session.
 *
 * Progress is counted rather than estimated: how many subject-classes have at
 * least one mark, and how many marks exist. A school about to lock an exam
 * needs to know whether anything is still missing, and "12 subjects" is the
 * only figure that answers it.
 *
 * The reading of the session — its terms, its classes and what each assessment
 * examines — is `loadExamSession`, shared with `/exams/hierarchy` so the list
 * and the tree can never disagree about the same year.
 */
export default async function ExamsPage() {
  const session = await requirePage('exams');
  const data = await loadExamSession();

  if (!data.ready) {
    return (
      <>
        <PageHeader title="Examinations" />
        <EmptyState
          icon={CalendarClock}
          title="Create an academic session first"
          description="An exam belongs to an academic year, so there is nowhere to create one yet."
        />
      </>
    );
  }

  return (
    <>
      {/* No "Hierarchy view" door in the header. Removed on request: the tree
          is a second reading of the same year, it is still in the Examinations
          menu at /exams/hierarchy, and a button beside the title made the list
          read as one of two modes rather than as the screen. */}
      <PageHeader
        title="Examinations"
        description={`Assessments for ${data.sessionName}, and the marks entered against them.`}
        breadcrumbs={[{ label: 'Examinations' }]}
      />

      <ExamManager
        exams={data.exams}
        terms={data.terms}
        classes={data.classes}
        sessionName={data.sessionName}
        sessions={data.sessions}
        currentSessionId={data.currentSessionId}
        canEdit={await canEditNow(session, 'exams')}
        canApprove={canApprove(
          { role: session.role, permissions: session.permissions },
          'exams',
        )}
      />
    </>
  );
}
