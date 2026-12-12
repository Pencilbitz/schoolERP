import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { StaffGuidedSetup } from '@/features/staff/setup/guided-setup';
import { loadStaffSetup } from '@/features/staff/setup/queries';
import type { StaffSetupKey } from '@/features/staff/setup/readiness';

export const metadata: Metadata = { title: 'Guided staff setup' };

const STEPS: StaffSetupKey[] = [
  'structure',
  'record',
  'reporting',
  'leave',
  'identity',
  'letters',
  'exits',
  'conduct',
];

/**
 * The staff module, set up one question at a time.
 *
 * Its own route rather than a mode of the screen below it, so it can be the
 * first row of the Staff menu, exactly as admission's and students' are.
 *
 * One gate, and it is `staff` — `loadStaffSetup` asks for it, and that is the
 * whole check. See the note on the student guide for why there is no second
 * `settings` requirement on top of it.
 *
 * It reads through the same loader Staff setup uses, so the two routes can
 * never show a school two different states of itself.
 */
export default async function GuidedStaffSetupPage({
  searchParams,
}: {
  searchParams: Promise<{ step?: string }>;
}) {
  const { step } = await searchParams;
  const data = await loadStaffSetup();

  return (
    <>
      <PageHeader
        title="Guided staff setup"
        description="Everything an employee record needs, in the order a school answers it. Each step opens the screen that owns it, so you can stop at any point and continue later."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Staff setup', href: '/settings/staff-setup' },
          { label: 'Guided setup' },
        ]}
      />

      <StaffGuidedSetup
        data={data}
        // Seeds the open step, so coming back from a screen with the browser's
        // Back button lands on the step that sent you there. An unknown value
        // falls through to "the first thing that is not done".
        initialStep={STEPS.includes(step as StaffSetupKey) ? (step as StaffSetupKey) : null}
      />
    </>
  );
}
