'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { fail, failed, ok, type ActionResult } from '@/lib/actions/result';
import { recordActivity, recordLogin } from '@/lib/audit';
import { landingFor } from '@/lib/auth/landing';
import type { SavedAccount } from '@/lib/auth/account-types';
import {
  captureActiveAccount,
  clearVault,
  dropAccount,
  findVaultEntry,
  listSavedAccounts,
  rememberAccount,
} from '@/lib/auth/account-vault';
import { createClient } from '@/lib/supabase/server';

/**
 * Switching between the logins this browser is already holding.
 *
 * The whole trick is in `@/lib/auth/account-vault` — read its header first.
 * This module is the choreography around it, and the ordering below is the part
 * that is easy to get wrong.
 */

/** The switcher's own data, for callers that cannot read cookies themselves. */
export async function savedAccounts(): Promise<SavedAccount[]> {
  return listSavedAccounts();
}

/**
 * Become one of the other saved accounts.
 *
 * ── The order, and why it is that order ────────────────────────────────────
 *   1. Capture the account being LEFT. Its refresh token is live right now and
 *      will never rotate again once its cookie is replaced, so this instant is
 *      the only moment a durable copy can be taken. Skip this and switching
 *      back lands on a token the auth server retired hours ago.
 *   2. Spend the target's refresh token. This is what actually writes the auth
 *      cookie: `refreshSession()` presents the token, receives a new session,
 *      and the SSR storage adapter puts it on the response.
 *   3. Re-save the target with the token it was just ISSUED. Rotation retired
 *      the one we spent; leaving it in the vault would make the second switch
 *      to this account fail even though the first worked.
 *
 * ── The failure this guards ────────────────────────────────────────────────
 * A rejected refresh does not merely fail. When the current access token has
 * already expired, auth-js concludes the session is dead and tears it down —
 * so a switch into an account whose token has been revoked could sign the user
 * out of the account they were happily using. Hence the restore below: the
 * token captured in step 1 has not been spent, so it can put things back.
 */
export async function switchAccount(userId: string): Promise<ActionResult<{ redirectTo: string }>> {
  const supabase = await createClient();

  const previous = await captureActiveAccount(supabase);
  if (previous?.userId === userId) {
    return ok({ redirectTo: landingFor(previous.role, previous.schoolId) });
  }

  const target = await findVaultEntry(userId);
  if (!target) {
    return fail('That account is no longer saved on this device. Sign in to it again.');
  }

  const { data, error } = await supabase.auth.refreshSession({
    refresh_token: target.refreshToken,
  });

  if (error || !data.session || !data.user) {
    await dropAccount(userId);
    await restore(supabase, previous);
    return fail(
      'That saved session has expired. Sign in to the account again to add it back.',
    );
  }

  // A deactivated account must not become a session, however good its token is
  // — the same rule the password and OTP paths apply.
  const { data: profile } = await supabase
    .from('profiles')
    .select('role, school_id, is_active')
    .eq('id', data.user.id)
    .maybeSingle();

  if (profile && !profile.is_active) {
    await recordLogin({
      email: target.email ?? data.user.email ?? userId,
      status: 'locked',
      schoolCode: target.schoolCode,
      reason: 'Account switch — deactivated',
    });
    await dropAccount(userId);
    await restore(supabase, previous);
    return fail('That account has been deactivated. Contact your administrator.');
  }

  // Step 3: the token we spent is retired; save the one that replaced it.
  await rememberAccount({
    ...target,
    role: profile?.role ?? target.role,
    schoolId: profile?.school_id ?? target.schoolId,
    lastUsedAt: Math.floor(Date.now() / 1000),
    refreshToken: data.session.refresh_token,
  });

  await recordLogin({
    email: target.email ?? data.user.email ?? userId,
    status: 'success',
    schoolCode: target.schoolCode,
    reason: 'Account switch',
  });

  revalidatePath('/', 'layout');
  return ok({ redirectTo: landingFor(profile?.role ?? target.role, profile?.school_id ?? target.schoolId) });
}

/**
 * Put the previous session back after a switch that did not happen.
 *
 * Only when it is actually gone. A refresh that failed while the access token
 * was still valid leaves the session standing, and spending the captured token
 * for no reason would rotate it out from under the copy just saved.
 */
async function restore(
  supabase: Awaited<ReturnType<typeof createClient>>,
  previous: Awaited<ReturnType<typeof captureActiveAccount>>,
): Promise<void> {
  if (!previous) return;

  const { data } = await supabase.auth.getSession();
  if (data.session) return;

  const { data: restored } = await supabase.auth.refreshSession({
    refresh_token: previous.refreshToken,
  });
  if (restored.session) {
    await rememberAccount({ ...previous, refreshToken: restored.session.refresh_token });
  }
}

/**
 * Forget a saved account on this device.
 *
 * Refuses on the account currently in use: removing it from the list while its
 * session is still live would leave a signed-in user the switcher cannot see,
 * and "sign out" is the control that means what they are asking for.
 */
export async function forgetAccount(userId: string): Promise<ActionResult<null>> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();

  if (claims?.claims?.sub === userId) {
    return fail('This is the account you are signed in as. Sign out of it instead.');
  }

  try {
    await dropAccount(userId);
  } catch (error) {
    return failed(error, { action: 'forgetAccount' });
  }

  revalidatePath('/', 'layout');
  return ok(null);
}

/**
 * Sign out of every saved account at once — the shared-computer exit.
 *
 * The plain `signOut()` in `./actions` ends only the current session and leaves
 * the others switchable, which is right for a person with two roles and wrong
 * for somebody standing up from a front-office machine. Both exist because the
 * two situations want opposite things.
 */
export async function signOutEverywhere(): Promise<never> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user?.email) {
    await recordActivity({ action: 'logout' });
    await recordLogin({ email: user.email, status: 'logout', reason: 'Signed out of all accounts' });
  }

  await supabase.auth.signOut({ scope: 'global' });
  await clearVault();

  revalidatePath('/', 'layout');
  redirect('/login');
}
