import { CalendarClock } from '@/components/icons';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { ExamSetupGuide } from '@/features/exams/setup/exam-guide';
import { loadExamSetup } from '@/features/exams/setup/queries';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Examination setup guide' };

/**
 * The examination module, set up in order.
 *
 * ── Why this module needed a guide ────────────────────────────────────────
 * The work is spread across nine screens and the order is not guessable. A
 * school's first fortnight goes: a grading scale, the terms, the
 * assessments, their subjects, each subject's columns, who may key, a card
 * design, the card mapped to classes, and only then marks. Every screen can
 * tell you what CAN be configured; none could tell you what IS, or what to do
 * next.
 *
 * Miss one and the failure arrives LATE and quiet — a card that prints
 * blanks, a teacher who cannot find their class, a result nobody can release
 * — weeks after the step that caused it. Fees needed this for the same reason
 * and got it first; the shape is deliberately theirs.
 *
 * ── One gate, and it is `exams` ───────────────────────────────────────────
 * The same as the fee, admission, student and staff guides. Everything it
 * links to is behind `exams` already, so a second grant here would only turn
 * away the person the row was shown to.
 */
export default async function ExamSetupGuidePage() {
  await requirePage('exams');
  const data = await loadExamSetup();

  if (!data.ready) {
    return (
      <>
        <PageHeader title="Examination setup" />
        <EmptyState
          icon={CalendarClock}
          title="Open an academic year first"
          description="Add a school year before setting up exams, marks and report cards."
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Examination setup"
        description="Nine steps, in order. Each one links to the screen that answers it."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Examinations', href: '/settings/examinations' },
          { label: 'Setup guide' },
        ]}
      />

      <ExamSetupGuide steps={data.steps} sessionName={data.sessionName} />
    </>
  );
}
