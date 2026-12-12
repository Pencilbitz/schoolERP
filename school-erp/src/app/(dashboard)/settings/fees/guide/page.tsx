import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { FeeGuidedSetup } from '@/features/fees/setup/guided-setup';
import { loadFeeSetup } from '@/features/fees/setup/queries';
import type { FeeSetupKey } from '@/features/fees/setup/readiness';

export const metadata: Metadata = { title: 'Guided fee setup' };

const STEPS: FeeSetupKey[] = [
  'heads',
  'categories',
  'schedule',
  'structures',
  'allocation',
  'concessions',
  'fines',
  'counter',
  'numbering',
  'receipt',
];

/**
 * The fee module, set up one question at a time.
 *
 * ── Why this module needed a guide more than the others ────────────────────
 * Admission, Students and Staff each fail loudly when half-configured: a record
 * refuses to save, a certificate refuses to print. Fees fails silently and in
 * the one direction nobody checks. Every screen here computes what a family
 * owes from a chain — a head has a price, in a structure, for a class and a
 * category, split across a schedule's instalments, and the child has to be in
 * that category — and breaking any link produces ₹0 rather than an error.
 *
 * "Charged ₹0" renders identically whether a school has collected everything or
 * configured nothing, and a school reads the first of those. The dashboard
 * banner at `features/fees/readiness.ts` already names which link is open for a
 * school that is nearly there; this is the other audience, on day one, who does
 * not yet know what a fee head is or why a category exists when every child
 * pays the same.
 *
 * ── One gate, and it is `fees` ─────────────────────────────────────────────
 * `loadFeeSetup` asks for it, and that is the whole check — the same as the
 * admission, student and staff guides. It is reached from the Fee Counter menu
 * and from the fee settings hub, both filtered on `fees`, so a second grant
 * here would only turn away the bursar the row was shown to.
 *
 * It reads through one loader, so this route and any other surface that later
 * renders the same ten steps can never show a school two different states of
 * itself.
 */
export default async function GuidedFeeSetupPage({
  searchParams,
}: {
  searchParams: Promise<{ step?: string }>;
}) {
  const { step } = await searchParams;
  const data = await loadFeeSetup();

  return (
    <>
      <PageHeader
        title="Guided fee setup"
        // No number in the sentence. The count of steps is `FeeSetupKey`'s
        // business, and the day one is added or merged away the heading would
        // go on claiming ten while the rail beside it showed something else.
        // The wizard states the count itself, on every step.
        description={
          `Everything the fee module needs before it can bill and collect, in the order a school answers it. ` +
          (data.sessionName
            ? `Setup is filed under an academic year — these answers are ${data.sessionName}'s.`
            : `This school has no academic year yet, so fee setup is not filed under one.`)
        }
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Fees', href: '/settings/fees' },
          { label: 'Guided setup' },
        ]}
      />

      <FeeGuidedSetup
        data={data}
        // Seeds the open step, so coming back from a price list with the
        // browser's Back button lands on the step that sent you there. An
        // unknown value falls through to "the first thing that is not done".
        initialStep={STEPS.includes(step as FeeSetupKey) ? (step as FeeSetupKey) : null}
      />
    </>
  );
}
