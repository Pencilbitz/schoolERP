'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { SetupWizard } from '@/components/shared/setup/wizard';

import type { SetupTabKey } from './readiness';
import { readinessFor, type AdmissionSetupData } from './setup-data';
import { SetupStep } from './setup-steps';

/**
 * The guided setup, on its own route.
 *
 * ── Why it left the setup screen ───────────────────────────────────────────
 * It began as a mode Admission setup switched into, behind a button above the
 * tabs. That put the guide inside the thing it exists to explain: a school
 * meeting admissions for the first time had to find and read the seven-tab
 * screen before it could discover there was a way to be walked through it.
 *
 * It was then a tile in the settings hub, which was the same mistake one floor
 * up — a screen written for somebody who does not yet know the vocabulary,
 * reachable only from a hub they would have to already know the vocabulary to
 * search. It is the FIRST ROW of the Admission menu now. A person meeting a
 * module opens the module.
 *
 * ── Where it opens ─────────────────────────────────────────────────────────
 * On the first step that is neither done nor deliberately off — so a school
 * that has only the age ranges left lands on the age ranges, and one that has
 * never opened it lands on step one. Opening at step one every time would make
 * the guide something to click through rather than something to use.
 *
 * The step is component state and not a query parameter for the same reason the
 * workspace's tab is: every card here calls `router.refresh()` when it saves,
 * which keeps client state and would otherwise leave a history entry behind
 * every step.
 */
export function GuidedSetup({ data }: { data: AdmissionSetupData }) {
  const router = useRouter();
  const steps = useMemo(() => readinessFor(data), [data]);

  const [step, setStep] = useState<SetupTabKey>(
    () => steps.find((entry) => entry.status !== 'done' && entry.status !== 'off')?.key ?? 'steps',
  );

  return (
    <SetupWizard
      steps={steps}
      activeKey={step}
      compact
      onSelect={setStep}
      // Finishing and exiting are the same journey: everything is already
      // saved, so both hand the school the screen that shows what it now has.
      onExit={() => router.push('/settings/admission-setup')}
      exitLabel="Exit to setup"
      finishHint="Last step — Finish takes you to Admission setup."
      renderStep={(key) => <SetupStep step={key} data={data} />}
    />
  );
}
