import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { AccountsGuidedSetup } from '@/features/accounts/setup/guided-setup';
import { loadAccountsSetup } from '@/features/accounts/setup/queries';
import type { AccountsSetupKey } from '@/features/accounts/setup/readiness';

export const metadata: Metadata = { title: 'Guided account setup' };

const STEPS: AccountsSetupKey[] = [
  'roles',
  'staff',
  'portal',
  'directory',
  'parents',
  'delivery',
];

/**
 * Signing in, set up one question at a time.
 *
 * Its own route rather than a mode of the screen below it, so it can be a hub
 * tile — the first one under Users & Access, exactly as admission's, students'
 * and staff's are.
 *
 * It reads through `loadAccountsSetup`, which is gated on `accounts` — the same
 * grant Account activation itself is gated on, because this reads the same
 * tables to say the same things about them.
 */
export default async function GuidedAccountsSetupPage({
  searchParams,
}: {
  searchParams: Promise<{ step?: string }>;
}) {
  const [{ step }, data] = await Promise.all([searchParams, loadAccountsSetup()]);

  return (
    <>
      <PageHeader
        title="Guided account setup"
        // No number in the sentence: the count of steps is `AccountsSetupKey`'s
        // business, and the day one is added the heading would go on claiming
        // six while the rail beside it showed something else. The wizard states
        // the count itself, on every step.
        description="Every step needed to take a school from no logins at all to one where every employee and every family can sign in. They are asked in the order they must be done: roles before accounts, students before family logins, and a working message channel before hundreds of passwords are sent out."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'User accounts', href: '/settings/accounts' },
          { label: 'Guided setup' },
        ]}
      />

      <AccountsGuidedSetup
        data={data}
        // Seeds the open step, so coming back from a screen with the browser's
        // Back button lands on the step that sent you there. An unknown value
        // falls through to "the first thing that is not done".
        initialStep={STEPS.includes(step as AccountsSetupKey) ? (step as AccountsSetupKey) : null}
      />
    </>
  );
}
