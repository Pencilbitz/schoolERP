import { PasswordResetFlow } from '@/features/auth/password-reset-flow';

/**
 * Recovering a password with a code. The steps live in `PasswordResetFlow`,
 * shared with `/activate`, which starts one step later.
 *
 * `?from=add-account` when reached from "Add another account": the browser is
 * still signed in there, so the way back is that form, not `/login`.
 */
export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const { from } = await searchParams;
  return <PasswordResetFlow returnTo={from === 'add-account' ? '/add-account' : '/login'} />;
}
