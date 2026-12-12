'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';

import { SetupWizard } from '@/components/shared/setup/wizard';

import type { AccountsSetupKey } from './readiness';
import { readinessFor, type AccountsSetupData } from './setup-data';
import { AccountsSetupStep } from './setup-steps';

/**
 * Who can sign in to this school, set up one question at a time.
 *
 * Its own route rather than a mode of Settings → Account activation, so that it
 * can be a hub tile — the first one under Users & Access, exactly as
 * admission's, students' and staff's are. Somebody handed a new school does not
 * know that roles come before logins, or that a parent account is keyed on a
 * mobile number rather than on a child; a two-desk screen cannot tell them,
 * because a screen with two doors has no opinion about which to open first.
 *
 * ── Where it opens ─────────────────────────────────────────────────────────
 * On the first step that is neither done nor deliberately off, so a school with
 * only the sending left lands on the sending.
 *
 * ── Why the step is in the address bar ─────────────────────────────────────
 * Every one of these six steps opens a screen of its own, and the way back from
 * those is the browser's Back button. With the step held only in component
 * state, Back returned to the guide and started it over. `history.replaceState`
 * rather than `router.push`, so walking the rail leaves no trail of history
 * entries to click back through.
 */
export function AccountsGuidedSetup({
  data,
  initialStep,
}: {
  data: AccountsSetupData;
  /** Seeded from `?step=`, so Back from a screen lands where you left. */
  initialStep?: AccountsSetupKey | null;
}) {
  const router = useRouter();
  const steps = useMemo(() => readinessFor(data), [data]);

  const [step, setStep] = useState<AccountsSetupKey>(
    () =>
      initialStep ??
      steps.find((entry) => entry.status !== 'done' && entry.status !== 'off')?.key ??
      'roles',
  );

  useEffect(() => {
    window.history.replaceState(null, '', `${window.location.pathname}?step=${step}`);
  }, [step]);

  return (
    <SetupWizard
      steps={steps}
      activeKey={step}
      onSelect={setStep}
      onExit={() => router.push('/settings/accounts')}
      exitLabel="Exit to User accounts"
      finishHint="Last step — Finish takes you to User accounts."
      // Not "each one saves on its own": every step here opens the screen that
      // owns it. Two of the six mint accounts and send passwords out, which is
      // the last promise this page should make loosely.
      intro="Go through these in order. Each one opens the screen that owns it and saves there."
      renderStep={(key) => <AccountsSetupStep step={key} data={data} />}
    />
  );
}
