import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { StudentGuidedSetup } from '@/features/students/setup/guided-setup';
import { loadStudentSetup } from '@/features/students/setup/queries';
import type { StudentSetupKey } from '@/features/students/setup/readiness';

export const metadata: Metadata = { title: 'Guided student setup' };

const STEPS: StudentSetupKey[] = [
  'roll',
  'record',
  'documents',
  'identity',
  'letters',
  'exits',
  'conduct',
];

/**
 * The student module, set up one question at a time.
 *
 * Its own route rather than a mode of the screen below it, so that it can be
 * the first row of the Students menu. A school that has never enrolled a child
 * through this system does not know to look for a button halfway down a
 * seven-tab settings screen — which is exactly where admission's guide used to
 * live, and exactly why it moved.
 *
 * ── One gate, and it is `students` ─────────────────────────────────────────
 * `loadStudentSetup` asks for it, and that is the whole check — the same as
 * admission's guide, which asks `loadAdmissionSetup` and nothing else. It
 * briefly also required `settings` and redirected a caller without the student
 * grant, which was the right answer while this and the Students group page were
 * one address: the page had to open for anybody who could open a Settings
 * screen, and then explain why the list was empty. They are two addresses now.
 * This one is only ever reached from the Students menu row and from the setup
 * screen, both filtered by `students`, so a second grant here would only turn
 * away the clerk the row was shown to.
 *
 * It reads through the same loader Student setup uses, so the two routes can
 * never show a school two different states of itself.
 */
export default async function GuidedStudentSetupPage({
  searchParams,
}: {
  searchParams: Promise<{ step?: string }>;
}) {
  const { step } = await searchParams;
  const data = await loadStudentSetup();

  return (
    <>
      <PageHeader
        title="Guided student setup"
        // No number in the sentence. The count of steps is `StudentSetupKey`'s
        // business, and the day one is added or merged away the heading would
        // go on claiming seven while the rail beside it showed something else.
        // The wizard states the count itself, on every step.
        description="Everything a student record needs, asked one question at a time, in the order a school answers them. Each answer is saved separately, so you can stop at any point and continue later."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Student setup', href: '/settings/student-setup' },
          { label: 'Guided setup' },
        ]}
      />

      <StudentGuidedSetup
        data={data}
        // Seeds the open step, so coming back from a designer with the browser's
        // Back button lands on the step that sent you there. An unknown value
        // falls through to "the first thing that is not done".
        initialStep={STEPS.includes(step as StudentSetupKey) ? (step as StudentSetupKey) : null}
      />
    </>
  );
}
