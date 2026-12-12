import type { Metadata } from 'next';

import { PasswordResetFlow } from '@/features/auth/password-reset-flow';

export const metadata: Metadata = { title: 'Activate your account' };

/**
 * Where a NEW login is finished (2026-12-02).
 *
 * The school creates the account and sends an OTP by SMS and email; the person
 * comes here, types their username (or mobile, or email) and the OTP, and
 * chooses their password. The same steps as Forgot password, entered at the
 * code instead of at "send me one" — see `PasswordResetFlow`.
 */
export default async function ActivatePage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  // See /forgot-password: from "Add another account", the way back is there.
  const { from } = await searchParams;
  return (
    <PasswordResetFlow
      start="activate"
      returnTo={from === 'add-account' ? '/add-account' : '/login'}
    />
  );
}
