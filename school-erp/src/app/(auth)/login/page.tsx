import type { Metadata } from 'next';

import { brandingForHost } from '@/features/auth/branding';
import { listSavedAccounts } from '@/lib/auth/account-vault';

import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Sign in' };

/**
 * Where to go AFTER signing in, when the request that bounced here said.
 *
 * ── Why the sign-in screen has to carry a destination at all ───────────────
 * The app hands destinations out. The phone builds
 * `/parent/fees/pay?student=<id>` and opens it in a browser, a circular links
 * a family straight at a form, and the commoner case for both is a browser
 * with no session: the middleware bounces the request to `/login`, the parent
 * signs in, lands on the portal home, and nothing anywhere says the payment
 * they started was abandoned. The intent has to survive the sign-in or the
 * links are only good for somebody already signed in.
 *
 * ── Only a path, never a URL ───────────────────────────────────────────────
 * `next=https://elsewhere/` would be an open redirect wearing the school's own
 * domain, and a sign-in page is the last thing that should become a way to send
 * somebody somewhere else. This is the same test `app/auth/callback/route.ts`
 * applies to its own `next`, written the same way on purpose: `//evil.example`
 * is a protocol-relative URL and starts with a slash, which is why the second
 * half is not redundant.
 *
 * Nothing else is checked here. Whether this person may OPEN that path is not
 * this screen's question — the middleware re-asks it on arrival, as it does for
 * any address typed into the bar.
 */
function safeNext(value: string | string[] | undefined): string | null {
  const next = typeof value === 'string' ? value.trim() : null;
  if (!next || !next.startsWith('/') || next.startsWith('//')) return null;
  return next;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string | string[] }>;
}) {
  // The school this address belongs to, if it belongs to one. Resolved here and
  // handed down rather than looked up in the client, because the form no longer
  // asks for a code and so has nothing to look one up FROM.
  const [params, accounts, hostSchool] = await Promise.all([
    searchParams,
    listSavedAccounts(),
    brandingForHost(),
  ]);

  return (
    <LoginForm
      initialError={params.error}
      accounts={accounts}
      hostSchool={hostSchool}
      next={safeNext(params.next)}
    />
  );
}
