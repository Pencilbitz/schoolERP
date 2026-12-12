import type { Metadata } from 'next';
import Link from 'next/link';

import { LoginForm } from '@/app/(auth)/login/login-form';
import { brandingForHost } from '@/features/auth/branding';
import { MAX_SAVED_ACCOUNTS } from '@/lib/auth/account-types';
import { listSavedAccounts } from '@/lib/auth/account-vault';
import { getSession } from '@/lib/auth/session';
import { landingFor } from '@/lib/auth/landing';

export const metadata: Metadata = { title: 'Add an account' };

/**
 * The second door.
 *
 * Reached from "Add another account" in the avatar menu, and the one sign-in
 * screen a signed-in user is allowed to open — the middleware exempts it by
 * name (see ACCOUNT_ROUTES in `@/lib/supabase/middleware`), because the rule
 * that sends an authenticated visitor away from `/login` is exactly the rule
 * that would make this button do nothing.
 *
 * It adds no auth path of its own. Signing in here runs the same `signIn()`
 * every other login runs, and that action saves the displaced session on its
 * way past — so arriving at the new account's dashboard leaves the old one one
 * tap away rather than gone.
 */
export default async function AddAccountPage() {
  const [session, accounts, hostSchool] = await Promise.all([
    getSession(),
    listSavedAccounts(),
    brandingForHost(),
  ]);
  const backHref = session ? landingFor(session.role, session.schoolId) : '/login';

  const full = accounts.length >= MAX_SAVED_ACCOUNTS;

  return (
    <div className="space-y-5">
      {full ? (
        <div className="space-y-3">
          <h2 className="text-2xl font-medium tracking-tight text-foreground">
            This device is full
          </h2>
          <p className="text-sm text-muted-foreground">
            {MAX_SAVED_ACCOUNTS} accounts are saved here. Remove an account from the account menu. Then add the new one.
          </p>
        </div>
      ) : (
        <LoginForm mode="add" hostSchool={hostSchool} />
      )}

      <p className="text-center text-xs text-muted-foreground">
        <Link
          href={backHref}
          className="rounded underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {session ? 'Cancel and go back' : 'Back to sign in'}
        </Link>
      </p>
    </div>
  );
}
