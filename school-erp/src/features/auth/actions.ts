'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { cookies, headers } from 'next/headers';

import { describeError, fail, failed, invalid, ok, type ActionResult, refusal } from '@/lib/actions/result';
import { recordActivity, recordLogin, touchDevice } from '@/lib/audit';
import { requireSession } from '@/lib/auth/session';
import { mustChangePassword } from '@/lib/auth/issued-password';
import {
  CHANGE_PASSWORD_ROUTE,
  MUST_CHANGE_COOKIE,
  MUST_CHANGE_COOKIE_OPTIONS,
} from '@/lib/auth/must-change-password';
import { landingFor } from '@/lib/auth/landing';
import { brandingForHost } from '@/features/auth/branding';
import { listDoors, type Door } from '@/lib/auth/doors';
import { enterDoor } from '@/lib/auth/enter-door';
import { sessionIdFromToken } from '@/lib/auth/session-id';
import {
  NO_ACCOUNT_MESSAGE,
  WRONG_PASSWORD_MESSAGE,
  accountForPhone,
  anyAccountFor,
  candidateEmails,
} from '@/lib/auth/candidates';
import { looksLikePhone } from '@/lib/auth/identifier';
import {
  claimAuthChallenge,
  consumeAuthChallenge,
  openAuthChallenge,
  resendAuthCode,
  parseSchoolChoice,
} from '@/lib/auth/auth-challenge';
import { MASTER_BRANDING, MASTER_SUBDOMAIN, isMasterCode } from '@/lib/auth/master-code';
import { TENANT_DOMAIN } from '@/lib/tenant-host';
import {
  captureActiveAccount,
  dropAccount,
  rememberSession,
} from '@/lib/auth/account-vault';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { slugify } from '@/lib/format';
import { publicStorageUrl } from '@/lib/storage/public';
import {
  emailChangeSchema,
  forgotPasswordSchema,
  loginSchema,
  signInCodeRequestSchema,
  signInCodeVerifySchema,
  resetPasswordSchema,
  schoolSetupSchema,
} from '@/features/auth/schema';
import type { SchoolRow } from '@/types/database';

export type SchoolBranding = Pick<
  SchoolRow,
  'id' | 'name' | 'code' | 'logo_url' | 'address' | 'phone' | 'email' | 'board'
>;

/**
 * Resolve a school code to its public branding. Runs before sign-in, so it goes
 * through the SECURITY DEFINER `school_by_code` function rather than a table
 * read (anon has no select grant on `schools`).
 */
export async function lookupSchool(code: string): Promise<ActionResult<SchoolBranding | null>> {
  const trimmed = code.trim();
  if (trimmed.length < 2) return ok(null);

  // The operator door is resolved in code, not in `schools` — see
  // `@/lib/auth/master-code` for why it is not a row.
  if (isMasterCode(trimmed)) return ok({ ...MASTER_BRANDING });

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('school_by_code', { p_code: trimmed });

  if (error) return failed(error, { action: 'lookupSchool' });
  const school = data?.[0];
  return ok(school ? { ...school, logo_url: publicStorageUrl('logos', school.logo_url) } : null);
}

/**
 * Sign in with a school code plus either an email or a username.
 *
 * Accounts created by the bulk-activation flows have no real mailbox; their
 * login email is synthesized deterministically from the username and the school
 * code — `.staff.local` for staff, `.student.local` for the student logins 0093
 * mints, `.parent.local` for the parent logins 0133 mints. Neither side of the
 * login form knows which kind of account it is typing a username for, so a bare
 * username tries all three in turn before giving up. See the loop below for what
 * that costs.
 */
export async function signIn(input: unknown): Promise<ActionResult<{ redirectTo: string }>> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { identifier, password, deviceId } = parsed.data;
  const supabase = await createClient();

  /**
   * Whoever is signed in right now, saved before this sign-in overwrites them.
   *
   * Signing in a SECOND account from the same browser is how the switcher gets
   * populated, and the sign-in below replaces the auth cookie the moment it
   * succeeds. The refresh token of the account being displaced can only be read
   * while that cookie is still standing — a moment later there is nothing left
   * to copy. See `@/lib/auth/account-vault`.
   */
  await captureActiveAccount(supabase);

  /**
   * The school named by the ADDRESS, and it outranks anything the form sent.
   *
   * A tenant subdomain is not a hint, it is the tenant: `tamilnadu.example.in`
   * admits that school and no other, whatever a crafted request claims. On the
   * common address this is null and the person's own memberships decide.
   */
  const hostSchool = await brandingForHost();
  const schoolCode = hostSchool?.code ?? parsed.data.schoolCode;

  /**
   * The operator door does not go through `schools`.
   *
   * `MASTER` is resolved in code — see `@/lib/auth/master-code`. Everything
   * below still runs: the credentials are checked the same way, the login is
   * audited the same way, and the role gate further down is what actually makes
   * this door an operator's rather than anyone's.
   */
  const viaMaster = Boolean(schoolCode && isMasterCode(schoolCode));

  /** Null on the common address: no school has been named, and none is assumed. */
  let school: { id: string; code: string } | null = null;

  if (viaMaster) {
    school = { id: MASTER_BRANDING.id, code: MASTER_BRANDING.code };
  } else if (schoolCode) {
    const { data: schools, error: lookupError } = await supabase.rpc('school_by_code', {
      p_code: schoolCode,
    });
    if (lookupError) return failed(lookupError, { action: 'signIn' });

    const found = schools?.[0];
    if (!found) {
      await recordLogin({
        email: identifier,
        status: 'failed',
        schoolCode,
        reason: 'Unknown school code',
        deviceId,
      });
      return fail('That school code was not recognised.');
    }
    school = found;
  }

  const isUsername = !identifier.includes('@');

  /**
   * A bare username at the master door names an address no account has ever
   * had — `someone@master.staff.local`. Saying so beats three doomed round
   * trips ending in "incorrect username or password".
   */
  if (viaMaster && isUsername) {
    await recordLogin({
      email: identifier,
      status: 'failed',
      schoolCode,
      reason: 'Username at the master door',
      deviceId,
    });
    return fail('Platform administrators sign in with their email address.');
  }

  /**
   * The addresses to try, in order.
   *
   * With a school in hand the old three-domain chain still applies and is
   * cheaper: a phone resolved inside that school, else the staff, student and
   * parent addresses that school would have minted. Without one, the candidates
   * are found across the platform — see `candidateEmails`.
   */
  let attempts: string[];

  if (school) {
    const codeSlug = slugify(school.code);

    // Tried BEFORE the synthetic domains: slugifying a number would produce
    // `9000000001@demo.staff.local`, a different account at every school, which
    // is exactly what a shared login must not be.
    const phoneEmail =
      isUsername && !viaMaster && looksLikePhone(identifier)
        ? await accountForPhone(school.id, identifier)
        : null;

    attempts = phoneEmail
      ? [phoneEmail]
      : isUsername
        ? ['staff', 'student', 'parent'].map((kind) => `${slugify(identifier)}@${codeSlug}.${kind}.local`)
        : [identifier.toLowerCase()];
  } else {
    attempts = await candidateEmails(identifier);
  }

  let email = attempts[0] ?? identifier.toLowerCase();
  let result = await supabase.auth.signInWithPassword({ email, password });

  /*
    The first attempt that SUCCEEDS stops the chain, so the cost is one round
    trip in the ordinary case and the length of the list only in the case where
    nothing works — which is a wrong password, where being slow is fine.
  */
  for (const candidate of attempts.slice(1)) {
    if (!result.error) break;
    const retry = await supabase.auth.signInWithPassword({ email: candidate, password });
    if (!retry.error) {
      email = candidate;
      result = retry;
    }
  }

  const { data, error } = result;

  if (error) {
    const badCredentials = error.message.toLowerCase().includes('invalid');
    // Only for a plain refusal: an auth-server fault keeps its own message.
    const known = badCredentials ? await anyAccountFor(attempts.length ? attempts : [email]) : true;
    await recordLogin({
      email,
      status: 'failed',
      schoolCode,
      reason: known ? 'Bad credentials' : 'No such account',
      deviceId,
    });
    /*
     * Labelled, so the rare auth failure that IS a defect is findable.
     *
     * A wrong password no longer reaches the error log at all — it is an
     * expected refusal now, see `EXPECTED_AUTH_CODES`. What still comes
     * through here is the auth server breaking, a send quota exhausted, a
     * provider turned off: all worth a row, and all of them useless filed
     * under `action:unknown`, which is where every one of them has been
     * going. The name has to be passed explicitly because `refusal()`
     * defaults the context to `{}`.
     */
    return refusal(
      error,
      badCredentials
        ? known
          ? WRONG_PASSWORD_MESSAGE
          : NO_ACCOUNT_MESSAGE
        : describeError(error),
      { action: 'signIn' },
    );
  }

  /**
   * Which ways in does this person actually have?
   *
   * Asked HERE, beside the profile read, rather than after the role gates below
   * — the two are independent questions about a user whose password has already
   * been accepted, and running them one after the other put two more hops on
   * the critical path of every sign-in. Nothing is decided on the doors until
   * the gates have had their say, so a refused sign-in is still refused; it has
   * merely also read a list it then throws away.
   *
   * On a tenant subdomain the answer is narrowed to that school before it is
   * computed, not filtered afterwards — a school this person also belongs to
   * must never reach a browser that the address says may only know about one.
   * That is the whole of "no other schools, no search" (see `choose-school`).
   */
  const lockedTo = hostSchool?.id ?? null;
  const doorsPromise = listDoors(data.user.id, lockedTo).catch(() => [] as Door[]);

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, school_id, is_active')
    .eq('id', data.user.id)
    .maybeSingle();

  if (profile && !profile.is_active) {
    // 'global' on purpose: the account is closed, so every session it still
    // holds — other browsers, the phone app — goes with it.
    await supabase.auth.signOut({ scope: 'global' });
    await recordLogin({
      email,
      status: 'locked',
      schoolCode,
      reason: 'Account deactivated',
      deviceId,
    });
    return fail('This account has been deactivated. Contact your administrator.');
  }

  /**
   * One door each, and only one — but only when a door was named.
   *
   * The master code admits platform operators and nobody else; a tenant code
   * admits everybody else and no operator. Enforcing BOTH directions is what
   * keeps the audit trail readable. On the common address no code was typed, so
   * there is no claim to contradict: an operator who signs in there is routed
   * to the panel by their role, below, and audited as themselves.
   */
  if (viaMaster && profile?.role !== 'super_admin') {
    // Every refusal below discards only the session THIS attempt just minted
    // ('local'). The password was right; signing the person out of their
    // other devices for knocking on the wrong door is what the supabase-js
    // default ('global') would do.
    await supabase.auth.signOut({ scope: 'local' });
    await recordLogin({
      email,
      status: 'failed',
      schoolCode,
      reason: 'Not a platform operator',
      deviceId,
    });
    return fail('This sign-in is for platform administrators. Use your school\'s own address.');
  }

  if (school && !viaMaster && profile?.role === 'super_admin') {
    await supabase.auth.signOut({ scope: 'local' });
    await recordLogin({
      email,
      status: 'failed',
      schoolCode,
      reason: 'Operator at a tenant door',
      deviceId,
    });
    return fail(`Platform administrators sign in at ${MASTER_SUBDOMAIN}.${TENANT_DOMAIN}.`);
  }

  /*
    Three independent writes, and none of them is waiting on the others: the
    audit row, the device row, and the vault entry that makes this account
    switchable from the avatar menu. Awaited together rather than in turn,
    because in turn is three more hops between the password being accepted and
    the browser being told where to go.
  */
  const settle = async (redirectTo: string, reason?: string) => {
    const [, , , mustChange] = await Promise.all([
      recordLogin({ email, status: 'success', schoolCode, reason, deviceId }),
      deviceId ? touchDevice(deviceId) : Promise.resolve(),
      data.session ? rememberSession(supabase, data.session) : Promise.resolve(),
      // The school ticked "change at next sign-in" when it set this password
      // (0639). The cookie is what the proxy holds them on the change screen
      // with; the destination rides along so they land where they meant to.
      mustChangePassword(data.user.id),
    ]);
    revalidatePath('/', 'layout');

    const jar = await cookies();
    if (mustChange) {
      jar.set(MUST_CHANGE_COOKIE, data.user.id, MUST_CHANGE_COOKIE_OPTIONS);
      return ok({
        redirectTo: `${CHANGE_PASSWORD_ROUTE}?next=${encodeURIComponent(redirectTo)}`,
      });
    }
    // A cookie left by another account on this browser holds nobody else.
    if (jar.get(MUST_CHANGE_COOKIE)) jar.delete(MUST_CHANGE_COOKIE);
    return ok({ redirectTo });
  };

  // Operators belong to no school and hold no doors; the panel is the whole app.
  if (profile?.role === 'super_admin') return settle('/master');

  const doors = await doorsPromise;

  if (doors.length === 0) {
    /*
      Nobody, anywhere — except the very first admin, who has no school yet and
      belongs at the setup wizard rather than at a refusal.
    */
    if (!profile?.school_id) return settle(landingFor(profile?.role ?? undefined, null));

    await supabase.auth.signOut({ scope: 'local' });
    await recordLogin({
      email,
      status: 'failed',
      schoolCode,
      reason: 'Account belongs to another school',
      deviceId,
    });
    return fail(
      hostSchool
        ? 'This account does not belong to this school.'
        : 'This account is not attached to any school yet. Ask your administrator.',
    );
  }

  /**
   * One way in is not a question.
   *
   * The great majority of people are here — one school, one kind of session —
   * and they land exactly as they always did. The chooser is for the few, and
   * costs the many nothing.
   */
  if (doors.length === 1) {
    const entered = await enterDoor(
      data.user.id,
      doors[0],
      sessionIdFromToken(data.session?.access_token),
    );
    if (!entered.ok) {
      await supabase.auth.signOut({ scope: 'local' });
      await recordLogin({ email, status: 'failed', schoolCode, reason: 'Could not enter', deviceId });
      return fail('Your access to that school has been withdrawn. Ask your administrator.');
    }
    return settle(entered.redirectTo);
  }

  return settle('/choose-school', 'Choosing between doors');
}

/**
 * Sign in with a one-time code, to an address OR a mobile number.
 *
 * -- What this replaced, and why -------------------------------------------
 * `requestOtp`/`verifyOtp` asked for an email and handed it to Supabase's own
 * email OTP. That works for a real mailbox and for nothing else, so it refused
 * by name every account carrying a synthetic `.staff.local` / `.student.local`
 * / `.parent.local` address — which is most of them. A parent whose only
 * identifier is a mobile number could not use it at all.
 *
 * 0491 had already built the machinery to reach that parent, one screen away on
 * `/forgot-password`. Leaving the two screens disagreeing about who exists —
 * reset your password by SMS, but sign in by email only — was the confusing
 * half-state this removes. Both now start from the same identifier and go
 * through `@/lib/auth/auth-challenge`.
 *
 * -- Why a code can mint a session at all ----------------------------------
 * `generateLink` asks the auth server for a magic link and RETURNS it rather
 * than mailing it, so the token hash can be redeemed here, in this request, for
 * a real session. Nothing is sent and no password is invented. It is the same
 * primitive the driver uses to sign in as an account with no password on
 * record, and the reason a code can be a way in rather than only a way to
 * change a password.
 *
 * The code is proved BEFORE the link is minted, and the challenge is spent the
 * moment it is proved — see the order in `verifySignInCode`.
 */
export async function requestSignInCode(
  input: unknown,
): Promise<
  ActionResult<
    | { challengeId: string; channel: 'sms' | 'email'; hint: string; expiresInMinutes: number }
    | { chooseSchool: { id: string; name: string }[] }
  >
> {
  const parsed = signInCodeRequestSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const hostSchool = await brandingForHost();
  const choice = parseSchoolChoice(parsed.data.schoolId);

  /*
   * The subdomain names the school and always wins. On the bare domain nothing
   * does, so a number linked to several schools gets "Which school?" and the
   * code goes out through the one picked — never the oldest by default. The
   * side (Parent / Staff) is honoured on a subdomain too: that is where a
   * number that is both at this one school gets asked.
   */
  const outcome = await openAuthChallenge({
    purpose: 'sign_in',
    rawIdentifier: parsed.data.identifier,
    hostSchoolId: hostSchool?.id ?? choice?.schoolId ?? null,
    hostPortal:
      hostSchool && choice?.schoolId !== hostSchool.id ? null : (choice?.portal ?? null),
    offerSchools: true,
  });

  if (outcome.status === 'refused') {
    return fail(outcome.error, outcome.field ? { [outcome.field]: [outcome.error] } : undefined);
  }

  /*
   * No school, no gateway, and — unlike a password reset — no fallback.
   *
   * A reset can drop back to Supabase's own mailer and a recovery link, because
   * a link that lands on `/reset-password` still does the job. There is no
   * equivalent for signing in: the mailed magic link would bypass the door
   * checks below entirely, which are the whole reason this action exists. A
   * platform operator in that position has a password, and that is the path.
   */
  // Linked to several schools (or both sides of one): nothing sent, ask which.
  if (outcome.status === 'choose-school') return ok({ chooseSchool: outcome.schools });

  if (outcome.status === 'no-school') {
    return fail(
      'This account is not attached to any school yet, so no code can be sent to it. ' +
        'Sign in with your password, or ask your administrator.',
    );
  }

  return ok(outcome.challenge);
}

export async function resendSignInCode(challengeId: unknown): Promise<ActionResult<null>> {
  if (typeof challengeId !== 'string' || challengeId.length === 0) return ok(null);

  const outcome = await resendAuthCode(challengeId, 'sign_in');
  return outcome.ok ? ok(null) : fail(outcome.error);
}

export async function verifySignInCode(
  input: unknown,
): Promise<ActionResult<{ redirectTo: string }>> {
  const parsed = signInCodeVerifySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { challengeId, code, deviceId } = parsed.data;

  const claim = await claimAuthChallenge(challengeId, code, 'sign_in');
  if (claim.status === 'refused') return fail(claim.error);

  /*
   * Spent the moment it is proved, before anything is minted.
   *
   * A sign-in has no second round trip to protect — there is no ticket and no
   * "now choose a password" step — so the challenge has done its whole job
   * here. Consuming first means two submissions racing produce one session
   * between them, and a replayed challenge id finds nothing left.
   */
  if (!(await consumeAuthChallenge(challengeId, 'sign_in'))) {
    return fail('That code has already been used. Ask for a new one.');
  }

  const admin = createAdminClient();
  const { data: account } = await admin
    .from('profiles')
    .select('email, role, school_id, is_active')
    .eq('id', claim.userId)
    .maybeSingle();

  if (!account?.email) return fail('This account cannot be signed into with a code.');
  const email = account.email;

  if (!account.is_active) {
    await recordLogin({ email, status: 'locked', reason: 'Account deactivated', deviceId });
    return fail('This account has been deactivated. Contact your administrator.');
  }

  const supabase = await createClient();

  /**
   * Whoever is signed in right now, saved before this sign-in overwrites them.
   *
   * Signing in a SECOND account from the same browser is how the switcher gets
   * populated, and redeeming the link below replaces the auth cookie the moment
   * it succeeds. The refresh token of the account being displaced can only be
   * read while that cookie is still standing. See `@/lib/auth/account-vault`.
   */
  await captureActiveAccount(supabase);

  // The address outranks everything, exactly as it does in `signIn`.
  const hostSchool = await brandingForHost();
  const schoolCode = hostSchool?.code ?? undefined;
  const viaMaster = Boolean(schoolCode && isMasterCode(schoolCode));

  /*
   * Mint a link and redeem it here. Nothing is mailed: `generateLink` returns
   * the token rather than sending it, which is what lets a proved code become a
   * session without inventing a password for an account somebody uses.
   */
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email,
  });

  if (linkError || !link?.properties?.hashed_token) {
    await recordLogin({ email, status: 'failed', schoolCode, reason: 'Could not mint a session', deviceId });
    return fail('Could not complete the sign-in. Please try again.');
  }

  const { data, error } = await supabase.auth.verifyOtp({
    type: 'email',
    token_hash: link.properties.hashed_token,
  });

  if (error || !data.user) {
    await recordLogin({ email, status: 'failed', schoolCode, reason: 'Session exchange refused', deviceId });
    return fail('Could not complete the sign-in. Please try again.');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, school_id, is_active')
    .eq('id', data.user.id)
    .maybeSingle();

  // Same three checks as the password path, in the same order. A one-time code
  // proves the number or the mailbox, never which door it may open.
  if (viaMaster && profile?.role !== 'super_admin') {
    await supabase.auth.signOut({ scope: 'local' });
    await recordLogin({ email, status: 'failed', schoolCode, reason: 'Not a platform operator', deviceId });
    return fail('This sign-in is for platform administrators. Use your school\'s own address.');
  }

  if (schoolCode && !viaMaster && profile?.role === 'super_admin') {
    await supabase.auth.signOut({ scope: 'local' });
    await recordLogin({ email, status: 'failed', schoolCode, reason: 'Operator at a tenant door', deviceId });
    return fail(`Platform administrators sign in at ${MASTER_SUBDOMAIN}.${TENANT_DOMAIN}.`);
  }

  const settle = async (redirectTo: string, reason = 'Sign-in code') => {
    await recordLogin({ email, status: 'success', schoolCode, reason, deviceId });
    if (deviceId) await touchDevice(deviceId);
    if (data.session) await rememberSession(supabase, data.session);
    revalidatePath('/', 'layout');
    return ok({ redirectTo });
  };

  if (profile?.role === 'super_admin') return settle('/master');

  /*
    The same door resolution as the password path, and narrowed by the address
    the same way: a code proves the number, never which school it may enter, so
    the schools are read from memberships rather than from the code.
  */
  const doors = await listDoors(data.user.id, hostSchool?.id ?? null);

  if (doors.length === 0) {
    if (!profile?.school_id) return settle(landingFor(profile?.role ?? undefined, null));

    await supabase.auth.signOut({ scope: 'local' });
    await recordLogin({
      email,
      status: 'failed',
      schoolCode,
      reason: 'Account belongs to another school',
      deviceId,
    });
    return fail(
      hostSchool
        ? 'This account does not belong to this school.'
        : 'This account is not attached to any school yet. Ask your administrator.',
    );
  }

  if (doors.length === 1) {
    const entered = await enterDoor(
      data.user.id,
      doors[0],
      sessionIdFromToken(data.session?.access_token),
    );
    if (!entered.ok) {
      await supabase.auth.signOut({ scope: 'local' });
      await recordLogin({ email, status: 'failed', schoolCode, reason: 'Could not enter', deviceId });
      return fail('Your access to that school has been withdrawn. Ask your administrator.');
    }
    return settle(entered.redirectTo);
  }

  return settle('/choose-school', 'Sign-in code · choosing between doors');
}

export async function signOut(): Promise<never> {
  const supabase = await createClient();

  // Read the actor before the session is torn down, or there is nobody to
  // attribute the sign-out to.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user?.email) {
    await recordActivity({ action: 'logout' });
    await recordLogin({ email: user.email, status: 'logout' });
  }

  /**
   * Signing out drops THIS account from the switcher, and leaves the others.
   *
   * The alternative — keeping it listed so it can be switched back into without
   * a password — would make "sign out" mean nothing at all on a shared machine.
   * Anyone who wants the whole browser cleared has `signOutEverywhere()` in
   * `./account-actions`, which is the control the shared-computer case wants.
   *
   * The remaining accounts are why /login lists them: the sign-out lands there,
   * and one tap is back inside another of them.
   *
   * `scope: 'local'` is load-bearing. supabase-js defaults to `global`, which
   * revokes EVERY session this person holds anywhere — the mobile app's
   * refresh token included, so each sign-out here was silently signing their
   * phone out on the server.
   */
  if (user) await dropAccount(user.id);

  await supabase.auth.signOut({ scope: 'local' });
  revalidatePath('/', 'layout');
  redirect('/login');
}

export async function requestPasswordReset(input: unknown): Promise<ActionResult<null>> {
  const parsed = forgotPasswordSchema.safeParse(input);
  if (!parsed.success) return fail('Enter a valid email address.');

  const supabase = await createClient();
  const headerList = await headers();
  const origin =
    headerList.get('origin') ??
    `https://${headerList.get('host') ?? 'localhost:3000'}`;

  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${origin}/reset-password`,
  });

  // Do not leak whether the address exists.
  if (error && !error.message.toLowerCase().includes('not found')) {
    return failed(error, { action: 'requestPasswordReset' });
  }
  return ok(null);
}

/**
 * Change the address this account signs in with.
 *
 * ── Nothing changes until the new address is proved ────────────────────────
 * The account keeps its old address until somebody opens the link sent to the
 * new one. That ordering is the whole safety of it: a typo, or an address the
 * person cannot actually reach, costs them a confirmation they never receive
 * rather than the account they were trying to secure.
 *
 * Depending on how the project is configured, a confirmation may also go to the
 * CURRENT address — which is what stops somebody who has walked up to an
 * unlocked laptop from quietly moving the account to their own inbox. The card
 * tells the user to check both, because being told to watch one inbox and
 * needing to watch two is how a change silently stalls.
 *
 * The link lands back on this application's own account page, not on any
 * provider's screen.
 */
export async function requestEmailChange(input: unknown): Promise<ActionResult<{ email: string }>> {
  const parsed = emailChangeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const supabase = await createClient();
  const { data: current } = await supabase.auth.getUser();

  if (current.user?.email?.toLowerCase() === parsed.data.email.toLowerCase()) {
    return fail('That is already the address on this account.');
  }

  const origin = (await headers()).get('origin') ?? '';
  const { error } = await supabase.auth.updateUser(
    { email: parsed.data.email },
    { emailRedirectTo: `${origin}/auth/callback?next=/settings/profile` },
  );

  // `'origin'` was the local two lines up, not the action — a mislabel that
  // filed every failed address change under a route name nothing searches for.
  if (error) return failed(error, { action: 'requestEmailChange' });
  return ok({ email: parsed.data.email });
}

export async function updatePassword(input: unknown): Promise<ActionResult<null>> {
  const parsed = resetPasswordSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return failed(error, { action: 'updatePassword' });

  // Their own password now, which is what "change at next sign-in" asked for.
  // The 0639 trigger has already dropped the stored one; this lets them out of
  // the change screen.
  const jar = await cookies();
  if (jar.get(MUST_CHANGE_COOKIE)) jar.delete(MUST_CHANGE_COOKIE);

  revalidatePath('/', 'layout');
  return ok(null);
}

/**
 * First-run: an authenticated admin with no school creates one and is bound to
 * it. `seed_school_defaults` fires from a trigger, so the new tenant lands with
 * an Administrator role, merge fields and starter fee types already in place.
 */
export async function createSchool(input: unknown): Promise<ActionResult<{ schoolId: string }>> {
  const parsed = schoolSetupSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireSession();
    if (session.profile.school_id) {
      return fail('Your account is already linked to a school.');
    }

    const supabase = await createClient();

    /*
     * One RPC, not an insert followed by an update (0389).
     *
     * This was `.insert(…).select('id').single()`, and it could not work: the
     * founder is not bound to the school until the NEXT statement, so
     * `schools_read` refused the row PostgREST asks back — and a refused read
     * takes the insert down with it. Every attempt answered "new row violates
     * row-level security policy", the wizard cleared its fields and said
     * nothing, and no school could be created through the product at all.
     *
     * The function also closes the window the two statements opened: between
     * the insert and the profile update sat a school with no administrator, and
     * that was the state left behind if the second half failed — a tenant
     * nobody can sign in to, holding a school code that is now taken.
     */
    const { data: schoolId, error } = await supabase.rpc('create_school_for_current_user', {
      p_name: parsed.data.name,
      p_code: parsed.data.code,
      p_board: parsed.data.board || null,
      p_address: parsed.data.address || null,
      p_phone: parsed.data.phone || null,
      p_email: parsed.data.email || null,
    });

    if (error) {
      return fail(
        error.code === '23505'
          ? `The school code "${parsed.data.code}" is already taken.`
          : describeError(error),
      );
    }

    revalidatePath('/', 'layout');
    return ok({ schoolId: schoolId as string });
  } catch (error) {
    return failed(error, { action: 'createSchool' });
  }
}
