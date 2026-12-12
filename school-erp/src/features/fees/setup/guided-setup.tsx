'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';

import { SetupWizard } from '@/components/shared/setup/wizard';

import type { FeeSetupKey } from './readiness';
import { readinessFor, type FeeSetupData } from './setup-data';
import { FeeSetupStep } from './setup-steps';

/**
 * The fee module's setup, asked one question at a time.
 *
 * Its own route rather than a mode of Settings → Fees, so that it can be the
 * first row of the Fee Counter menu. Somebody meeting this module for the first
 * time does not know to look for a walkthrough inside a hub of nineteen tiles —
 * and the fee hub is the one place in the product where knowing which of the
 * nineteen to open first IS the problem being solved.
 *
 * ── Where it opens ─────────────────────────────────────────────────────────
 * On the first step that is neither done nor deliberately off, so a school with
 * only the receipt design left lands on the receipt design rather than reading
 * nine ticks to get there.
 *
 * ── Why the step is in the address bar ─────────────────────────────────────
 * Every one of these ten steps opens a screen of its own, and the way back from
 * those is the browser's Back button. With the step held only in component
 * state, Back returned to the guide and started it over — which on a ten-step
 * walk is the difference between a guide and a maze. `history.replaceState`
 * rather than `router.push`, so walking the rail leaves no trail of history
 * entries to click back through.
 */
export function FeeGuidedSetup({
  data,
  initialStep,
}: {
  data: FeeSetupData;
  /** Seeded from `?step=`, so Back from a screen lands where you left. */
  initialStep?: FeeSetupKey | null;
}) {
  const router = useRouter();
  const steps = useMemo(() => readinessFor(data), [data]);

  const [step, setStep] = useState<FeeSetupKey>(
    () =>
      initialStep ??
      steps.find((entry) => entry.status !== 'done' && entry.status !== 'off')?.key ??
      'heads',
  );

  useEffect(() => {
    window.history.replaceState(null, '', `${window.location.pathname}?step=${step}`);
  }, [step]);

  return (
    <SetupWizard
      steps={steps}
      activeKey={step}
      onSelect={setStep}
      onExit={() => router.push('/settings/fees')}
      exitLabel="Exit to fee settings"
      finishHint="Last step — Finish takes you to Fee settings."
      // Not "each one saves on its own": every fee step opens the screen that
      // owns it. Saying otherwise above ten buttons that navigate away is the
      // page promising something its reader is about to find out is untrue.
      intro="Go through these in order — each one depends on the ones above it. Every step opens the screen that owns it and saves there."
      renderStep={(key) => <FeeSetupStep step={key} data={data} />}
    />
  );
}
