'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';

import { SetupWizard } from '@/components/shared/setup/wizard';

import type { StudentSetupKey } from './readiness';
import { readinessFor, type StudentSetupData } from './setup-data';
import { StudentSetupStep } from './setup-steps';

/**
 * The student module's setup, asked one question at a time.
 *
 * ── Why it is a route, and the first row of the Students menu ──────────────
 * Admission learned this the expensive way: its guide began as a button above
 * the tabs, which put the guide inside the thing it exists to explain, and then
 * a tile in the settings hub, which asked somebody to search a hub for a word
 * they do not know yet. Somebody meeting the student module for the first time
 * opens the Students menu, so that is where this is — first, above the day's
 * work. Settings → Students offers it again under the gaps it reports.
 *
 * ── Where it opens ─────────────────────────────────────────────────────────
 * On the first step that is neither done nor deliberately off — so a school
 * with only the identity card left lands on the identity card, and one that has
 * never opened it lands on step one. Opening at step one every time would make
 * the guide something to click through rather than something to use.
 *
 * ── Why the step is in the address bar ─────────────────────────────────────
 * Four of the seven steps open a screen of their own — the form arranger, the
 * card designer, the letter gallery — and the way back from those is the
 * browser's Back button. With the step held only in component state, Back
 * returned to the guide and started it over. It is written with
 * `history.replaceState` rather than `router.push`, so walking the rail leaves
 * no trail of history entries to click back through, and so the three steps
 * that DO save in place can call `router.refresh()` without losing your place.
 */
export function StudentGuidedSetup({
  data,
  initialStep,
}: {
  data: StudentSetupData;
  /** Seeded from `?step=`, so Back from a designer lands where you left. */
  initialStep?: StudentSetupKey | null;
}) {
  const router = useRouter();
  const steps = useMemo(() => readinessFor(data), [data]);

  const [step, setStep] = useState<StudentSetupKey>(
    () =>
      initialStep ??
      steps.find((entry) => entry.status !== 'done' && entry.status !== 'off')?.key ??
      'roll',
  );

  useEffect(() => {
    // Same address, one more parameter — the point is only that the URL names
    // the step somebody is on before they leave for a designer.
    window.history.replaceState(null, '', `${window.location.pathname}?step=${step}`);
  }, [step]);

  return (
    <SetupWizard
      steps={steps}
      activeKey={step}
      onSelect={setStep}
      // Finishing and exiting are the same journey: everything is already
      // saved, so both hand the school the screen that shows what it now has.
      onExit={() => router.push('/settings/student-setup')}
      exitLabel="Exit to student setup"
      finishHint="Last step — Finish takes you to Student setup."
      renderStep={(key) => <StudentSetupStep step={key} data={data} />}
    />
  );
}
