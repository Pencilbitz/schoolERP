'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';

import { SetupWizard } from '@/components/shared/setup/wizard';

import type { StaffSetupKey } from './readiness';
import { readinessFor, type StaffSetupData } from './setup-data';
import { StaffSetupStep } from './setup-steps';

/**
 * The staff module's setup, asked one question at a time.
 *
 * Its own route rather than a mode of Settings → Staff, so that it can be the
 * first row of the Staff menu. Somebody meeting the staffroom for the first
 * time does not know to look for a button halfway down the screen the guide
 * exists to explain — and no more knows to search a settings hub for it.
 *
 * ── Where it opens ─────────────────────────────────────────────────────────
 * On the first step that is neither done nor deliberately off, so a school with
 * only the letters left lands on the letters.
 *
 * ── Why the step is in the address bar ─────────────────────────────────────
 * Every one of these eight steps opens a screen of its own, and the way back
 * from those is the browser's Back button. With the step held only in component
 * state, Back returned to the guide and started it over. `history.replaceState`
 * rather than `router.push`, so walking the rail leaves no trail of history
 * entries to click back through.
 */
export function StaffGuidedSetup({
  data,
  initialStep,
}: {
  data: StaffSetupData;
  /** Seeded from `?step=`, so Back from a screen lands where you left. */
  initialStep?: StaffSetupKey | null;
}) {
  const router = useRouter();
  const steps = useMemo(() => readinessFor(data), [data]);

  const [step, setStep] = useState<StaffSetupKey>(
    () =>
      initialStep ??
      steps.find((entry) => entry.status !== 'done' && entry.status !== 'off')?.key ??
      'structure',
  );

  useEffect(() => {
    window.history.replaceState(null, '', `${window.location.pathname}?step=${step}`);
  }, [step]);

  return (
    <SetupWizard
      steps={steps}
      activeKey={step}
      onSelect={setStep}
      onExit={() => router.push('/settings/staff-setup')}
      exitLabel="Exit to staff setup"
      finishHint="Last step — Finish takes you to Staff setup."
      // Not "each one saves on its own": every staff step opens the screen that
      // owns it. Saying otherwise above eight buttons that navigate away is the
      // page promising something its reader is about to find out is untrue.
      intro="Go through these in order. Each one opens the screen that owns it and saves there."
      renderStep={(key) => <StaffSetupStep step={key} data={data} />}
    />
  );
}
