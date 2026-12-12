import type { Metadata } from 'next';

import { ChangePasswordForm } from './change-password-form';

export const metadata: Metadata = { title: 'Choose your password' };

/**
 * Where somebody lands when the school asked them to change the password it
 * gave them (0639).
 *
 * The proxy holds them here until they do — see `MUST_CHANGE_COOKIE`. Anybody
 * signed in may open it, so it doubles as a plain "change my password" screen.
 *
 * `next` is honoured only as a same-site PATH: a full URL here would make the
 * sign-in flow an open redirect.
 */
export default async function ChangePasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';

  return <ChangePasswordForm next={safeNext} />;
}
