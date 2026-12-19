import 'server-only';

import { createClient as createSupabaseClient, type Session } from '@supabase/supabase-js';

import { recordLogin } from '@/lib/audit';
import {
  claimAuthChallenge,
  claimFirstPasswordCode,
  consumeAuthChallenge,
  isFirstPasswordCode,
  openAuthChallenge,
  resendAuthCode,
  type ChallengePurpose,
  parseSchoolChoice,
} from '@/lib/auth/auth-challenge';
import {
  NO_ACCOUNT_MESSAGE,
  WRONG_PASSWORD_MESSAGE,
  accountForPhone,
  anyAccountFor,
  candidateEmails,
} from '@/lib/auth/candidates';
import { listDoors, type Door, type DoorKind } from '@/lib/auth/doors';
import { enterDoor } from '@/lib/auth/enter-door';
import { looksLikePhone } from '@/lib/auth/identifier';
import { passwordHold } from '@/lib/auth/issued-password';
import { sessionIdFromToken } from '@/lib/auth/session-id';
import { slugify } from '@/lib/format';
import { createAdminClient } from '@/lib/supabase/server';
import type { Database } from '@/types/database';

/**
 * Signing in from the phone app.
 *
 * ── Why the app cannot simply talk to Supabase ─────────────────────────────
 * Every step of a SchoolDemo sign-in past "is this password right" needs the
 * service role, and the service role must never leave this building:
 *
 *  - **What was typed is not an address.** Most accounts here have no mailbox.
 *    A username becomes `<slug>@<code>.staff.local`, and which school minted it
 *    is not knowable from the phone; a parent's mobile number is not an address
 *    at all. Resolving either reads `profiles` and `guardians` across every
 *    tenant — see `@/lib/auth/candidates`, which is the same code the browser
 *    form goes through, deliberately shared rather than reimplemented here.
 *  - **Which doors this person holds** is a question about tenants the session
 *    is not scoped to, so RLS can only ever answer with the one they are
 *    already in (`listDoors`).
 *  - **Entering a door** writes `session_identity`, and `activate_membership` /
 *    `enter_parent_door` are REVOKED from `authenticated` on purpose (0343). An
 *    app holding an anon key cannot call them, which is the point: a session may
 *    not choose its own school.
 *
 * So the app posts credentials here, this runs the identical gate chain the web
 * form runs, and what goes back is the pair of tokens Supabase minted plus the
 * door that was entered. From that moment the app holds an ordinary Supabase
 * session and reads the tenant's data under RLS like any other client.
 *
 * ── What is deliberately different from the browser ────────────────────────
 * No cookies, so no account vault and no `captureActiveAccount` — the switcher
 * is a browser device and the app keeps its own list. No `brandingForHost`: a
 * phone has no Host header to be a tenant, so the doors alone decide, exactly
 * as they do on the common web address. And no platform operator: `/master` is
 * a desk, not a phone screen, so that role is refused by name rather than
 * landing somewhere the app cannot draw.
 */

/** What the app is handed to hold onto. Field names match Supabase's own. */
export interface MobileSession {
  access_token: string;
  refresh_token: string;
  expires_at: number | null;
  token_type: string;
}

export interface MobileAccount {
  id: string;
  email: string | null;
  fullName: string | null;
  phone: string | null;
  avatarUrl: string | null;
}

/**
 * Why a refusal happened, in one word the app can branch on.
 *
 * The sentence is for the person; this is for the code. `expired` means the
 * token no longer resolves and signing in again fixes it. `deactivated` means
 * the account itself has been switched off, and the app must throw its stored
 * session away rather than retry — a phone that treats the two alike is a
 * phone that keeps a withdrawn login alive until somebody taps Sign out.
 *
 * Added because the only deactivated check the app could reach answered with a
 * bare `{ ok: false }` and a sentence, which `DoorsApi.state` flattens to null
 * and `refreshDoors()` answers with `return` — so the one signal that an
 * account had been closed was indistinguishable from "the school's host did not
 * answer just now", and was treated as the latter.
 */
export type MobileRefusal = 'expired' | 'deactivated';

/**
 * A door, as the app draws it. `Door` itself is a server type.
 *
 * `kind` is `DoorKind` rather than a second copy of its members, which is how
 * it drifted: the list gained `student` in `@/lib/auth/doors` and a literal
 * union here would have gone on promising the phone only two kinds while the
 * route handed it three.
 */
export interface MobileDoor {
  schoolId: string;
  schoolName: string;
  schoolCode: string;
  logoUrl: string | null;
  address: string | null;
  kind: DoorKind;
  roleNames: string[];
  childNames: string[];
  isAdmin: boolean;
}

export type MobileSignIn =
  | { ok: false; message: string }
  /** One door, already entered: the app may go straight to its home screen. */
  | {
      ok: true;
      needsDoor: false;
      session: MobileSession;
      account: MobileAccount;
      door: MobileDoor;
      doors: MobileDoor[];
      /** See the note below this type. */
      mustChangePassword: boolean;
      /** See the note below this type. */
      firstPassword: boolean;
    }
  /** Several ways in. The session is real; nothing has been entered yet. */
  | {
      ok: true;
      needsDoor: true;
      session: MobileSession;
      account: MobileAccount;
      doors: MobileDoor[];
      /** See the note below this type. */
      mustChangePassword: boolean;
      /** See the note below this type. */
      firstPassword: boolean;
    };

/*
 * `mustChangePassword` — "change this password at the next sign-in" (0639),
 * for the phone.
 *
 * The browser is held on `/change-password` by a cookie that `signIn` sets and
 * the proxy reads. The phone has neither, so the same fact is carried in the
 * answer instead — on sign-in, and again on every session read, because the
 * app can be killed on the change screen and must open on it again. The source
 * is `issued_passwords.must_change`, which the 0639 trigger deletes the moment
 * the password hash changes: the flag goes away by itself when it stops being
 * true, whichever screen changed the password.
 *
 * Asked on the code path as well as the password path. A code proves the
 * mobile number; it does not make the password the school knows any less
 * known, and the app has no cookie left over from an earlier sign-in to
 * remember the request by.
 *
 * `firstPassword` — the same hold, for a login the school created by OTP that
 * has no password of its own yet (`passwordHold` is 'first', 2026-12-05). Its
 * owner signs in with the school's OTP on the ordinary code screen, and the app
 * asks for the password they will use from then on before it opens anything.
 * `mustChangePassword` is true as well, so the hold itself is one mechanism;
 * this only changes what the screen says.
 */

/**
 * A Supabase client that holds nothing.
 *
 * The server SDK used everywhere else in this app is the cookie-backed one, and
 * a route handler answering a phone has no cookie jar to be the session — the
 * tokens are the answer, not a side effect. `persistSession: false` also keeps
 * one request's sign-in out of the next request's client, which on a server
 * shared between every school is not a detail.
 */
function tokenlessClient() {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
}

/**
 * A Supabase client that IS the caller.
 *
 * Same anon key, with the app's access token on every request — so anything it
 * asks is answered under that person's RLS and, for the functions that read the
 * `session_id` claim, under that session's identity. The service role cannot
 * stand in for it: `auth.uid()` is null there.
 */
function userClient(accessToken: string) {
  return createSupabaseClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    },
  );
}

function asMobileSession(session: Session): MobileSession {
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at ?? null,
    token_type: session.token_type,
  };
}

function asMobileDoor(door: Door): MobileDoor {
  return {
    schoolId: door.schoolId,
    schoolName: door.schoolName,
    schoolCode: door.schoolCode,
    logoUrl: door.logoUrl,
    address: door.address,
    kind: door.kind,
    roleNames: door.roleNames,
    childNames: door.childNames,
    isAdmin: door.isAdmin,
  };
}

/**
 * Sign in with a password, from the app.
 *
 * The chain is the one in `signIn`: candidates, first password that is
 * accepted, active check, doors, and the single door entered without asking.
 * Every outcome is audited under the same `record_login` rows the web writes,
 * so one school's sign-in history reads as one history rather than two.
 */
export async function mobileSignIn(input: {
  identifier: string;
  password: string;
  deviceId?: string | null;
  /** "SchoolDemo on iPhone" — what the device list will call this phone. */
  deviceLabel?: string | null;
  /** `ios` or `android`. The device list groups on it. */
  platform?: string | null;
  /** Optional, and only ever a narrowing: the app may be pinned to one school. */
  schoolCode?: string | null;
}): Promise<MobileSignIn> {
  const identifier = input.identifier.trim();
  const deviceId = input.deviceId ?? null;

  if (!identifier || !input.password) {
    return { ok: false, message: 'Enter your username and password.' };
  }

  const supabase = tokenlessClient();

  /**
   * A school code is not asked for on the phone, and is honoured if sent.
   *
   * The app has no Host header to be a tenant, so the ordinary case is the
   * common address: the credentials identify the person and their memberships
   * name the schools. A build pinned to one school can still send its code, and
   * then the cheaper three-domain chain applies exactly as it does on a vanity
   * web address.
   */
  let attempts: string[];
  const isUsername = !identifier.includes('@');

  if (input.schoolCode) {
    const { data: schools } = await supabase.rpc('school_by_code', { p_code: input.schoolCode });
    const school = schools?.[0];
    if (!school) {
      await recordLogin({
        email: identifier,
        status: 'failed',
        schoolCode: input.schoolCode,
        reason: 'Unknown school code (app)',
        deviceId,
      });
      return { ok: false, message: 'That school code was not recognised.' };
    }

    const phoneEmail =
      isUsername && looksLikePhone(identifier) ? await accountForPhone(school.id, identifier) : null;

    const codeSlug = slugify(school.code);
    attempts = phoneEmail
      ? [phoneEmail]
      : isUsername
        ? ['staff', 'student', 'parent'].map(
            (kind) => `${slugify(identifier)}@${codeSlug}.${kind}.local`,
          )
        : [identifier.toLowerCase()];
  } else {
    attempts = await candidateEmails(identifier);
  }

  let email = attempts[0] ?? identifier.toLowerCase();
  let result = await supabase.auth.signInWithPassword({ email, password: input.password });

  for (const candidate of attempts.slice(1)) {
    if (!result.error) break;
    const retry = await supabase.auth.signInWithPassword({
      email: candidate,
      password: input.password,
    });
    if (!retry.error) {
      email = candidate;
      result = retry;
    }
  }

  if (result.error || !result.data.session || !result.data.user) {
    /*
     * A NEW login, typing the school's OTP where the password goes
     * (2026-12-05).
     *
     * When the school creates a login by OTP, the auth server holds a random
     * password nobody knows, so the password above can only fail. If what was
     * typed is six digits and the login it names is still waiting for its
     * first password, it is tried as the school's OTP — with that code's own
     * five-guess limit — and a right one signs in. `finishMobileSignIn` then
     * answers `firstPassword`, and the app asks for the password they will
     * use from now on before it opens anything. Same two fields, no separate
     * step.
     *
     * Every other login is untouched: no live school code, nothing is tried
     * and no guess is spent, and an ordinary reset code typed here still
     * buys nothing (`claimFirstPasswordCode` only looks at logins in that
     * state). A wrong code is the same sentence a wrong password gets.
     */
    const typed = input.password.trim();
    if (/^\d{6}$/.test(typed)) {
      const claim = await claimFirstPasswordCode(identifier, typed);
      if (claim?.status === 'ok' && (await consumeAuthChallenge(claim.challengeId, 'password_reset'))) {
        return signInWithProvedCode({
          userId: claim.userId,
          firstPassword: true,
          deviceId,
          deviceLabel: input.deviceLabel,
          platform: input.platform,
          reason: "App first sign-in, the school's OTP in the password field",
        });
      }
    }

    const known = await anyAccountFor(attempts.length ? attempts : [email]);
    await recordLogin({
      email,
      status: 'failed',
      schoolCode: input.schoolCode,
      reason: known ? 'Bad credentials (app)' : 'No such account (app)',
      deviceId,
    });
    return { ok: false, message: known ? WRONG_PASSWORD_MESSAGE : NO_ACCOUNT_MESSAGE };
  }

  const { session, user } = result.data;

  return finishMobileSignIn({
    supabase,
    session,
    userId: user.id,
    email,
    deviceId,
    deviceLabel: input.deviceLabel,
    platform: input.platform,
    schoolCode: input.schoolCode,
    reason: 'App sign-in',
  });
}

/* -------------------------------------------------------------------------- */
/* Signing in with a one-time code                                            */
/* -------------------------------------------------------------------------- */

/** What the app is told after it has asked for a code. */
export interface MobileAuthCode {
  challengeId: string;
  /**
   * Always 'email' since 2026-12-18. Still sent: app builds from before then
   * read it to choose their wording ('sms' added "by SMS"), and every one of
   * them already handles 'email'.
   */
  channel: 'email';
  /** The address it went to, masked: enough to recognise, not enough to learn. */
  hint: string;
  expiresInMinutes: number;
}

export type MobileCodeRequest =
  | { ok: false; message: string }
  | { ok: true; challenge: MobileAuthCode }
  /** Linked to several schools: nothing sent; ask again with one of these. */
  | { ok: true; chooseSchool: { id: string; name: string }[] };

/**
 * Send somebody a sign-in code, from the app.
 *
 * ── Why this is not `supabase.auth.signInWithOtp` ─────────────────────────
 * That is what the app used to call, and it could only ever work for the
 * minority of accounts created by somebody typing a real address. Every account
 * minted by bulk activation carries a synthetic `.staff.local` /
 * `.student.local` / `.parent.local` address, which is not a mailbox anywhere; a
 * parent signs in with a mobile number, which is not an address at all. Both
 * were handed to an email OTP and both got a reassuring screen and no code.
 *
 * So the app asks for a code the same way the browser does, through
 * `openAuthChallenge` — which takes a number, an address or a username and
 * mails the code to the real address on that person's record — and the only
 * thing that differs is the transport the answer travels back on.
 *
 * ── Why `hostSchoolId` is null ────────────────────────────────────────────
 * A phone has no Host header to be a tenant, exactly as in `mobileSignIn`. The
 * school the message goes out from is then the person's own membership, which
 * for all but a handful of people is their only one.
 */
export async function mobileRequestSignInCode(input: {
  identifier: string;
  /**
   * The school the person picked from the chooser. Searched alone, exactly as
   * a subdomain is on the web: the code goes out through that school or not
   * at all.
   */
  schoolId?: string | null;
  /** The app can show a chooser (newer versions send this). */
  offerSchools?: boolean;
}): Promise<MobileCodeRequest> {
  const identifier = input.identifier.trim();
  if (!identifier) {
    return { ok: false, message: 'Enter your mobile number, email or username.' };
  }

  const outcome = await openAuthChallenge({
    purpose: 'sign_in',
    rawIdentifier: identifier,
    hostSchoolId: parseSchoolChoice(input.schoolId)?.schoolId ?? null,
    hostPortal: parseSchoolChoice(input.schoolId)?.portal ?? null,
    offerSchools: input.offerSchools === true,
    // A login the school has just created gets the OTP the school already
    // sent, not a second email — that OTP is how it signs in the first time.
    reuseSchoolCode: true,
  });

  if (outcome.status === 'refused') return { ok: false, message: outcome.error };
  if (outcome.status === 'choose-school') return { ok: true, chooseSchool: outcome.schools };

  /*
   * No school, nothing to send from, and — unlike a password reset — no
   * fallback.
   *
   * A reset can drop back to Supabase's own mailer and a recovery link, because
   * a link that lands on the website still does the job. There is no equivalent
   * for signing in: a mailed magic link would bypass the door checks below,
   * which are the reason this path exists at all. The same refusal the web
   * screen gives, for the same reason.
   */
  if (outcome.status === 'no-school') {
    return {
      ok: false,
      message:
        'This account is not attached to any school yet, so no code can be sent to it. ' +
        'Sign in with your password, or ask your administrator.',
    };
  }

  return { ok: true, challenge: outcome.challenge };
}

/** It did not arrive. Same row, new code — see `resendAuthCode`. */
export async function mobileResendSignInCode(
  challengeId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!challengeId) return { ok: false, message: 'Ask for a new code.' };

  // The school's own OTP, handed to a new login's sign-in screen, is resent
  // as what it is — the row is read under its purpose.
  const purpose: ChallengePurpose = (await isFirstPasswordCode(challengeId))
    ? 'password_reset'
    : 'sign_in';
  const outcome = await resendAuthCode(challengeId, purpose);
  return outcome.ok ? { ok: true } : { ok: false, message: outcome.error };
}

/**
 * Prove a code and turn it into a session, from the app.
 *
 * ── Why a code can mint a session at all ──────────────────────────────────
 * `generateLink` asks the auth server for a magic link and RETURNS it rather
 * than mailing it, so the token hash can be redeemed here, in this request, for
 * a real session. Nothing is sent and no password is invented. It is the same
 * primitive `verifySignInCode` uses in the browser.
 *
 * The code is proved and SPENT before the link is minted: a sign-in has no
 * second round trip to protect, so the challenge has done its whole job by
 * then, and consuming first means two submissions racing produce one session
 * between them.
 *
 * ── Why the door chain is the same one ────────────────────────────────────
 * A one-time code proves a number or a mailbox and never which school it may
 * open. So everything past the session is `finishMobileSignIn`, shared with the
 * password path: the deactivated check, the operator refusal, the doors, and
 * the single door entered without asking.
 */
export async function mobileSignInWithCode(input: {
  challengeId: string;
  code: string;
  deviceId?: string | null;
  deviceLabel?: string | null;
  platform?: string | null;
}): Promise<MobileSignIn> {
  const deviceId = input.deviceId ?? null;

  /*
   * The school's OTP for a login it has just created arrives here too: asked
   * for a code, `openAuthChallenge` handed the app that challenge instead of
   * sending another (2026-12-05). It is read under its own purpose, and the
   * session it mints is held on "Set your password" by `firstPassword` below
   * until the owner has chosen one.
   */
  const schoolCode = await isFirstPasswordCode(input.challengeId);
  const purpose: ChallengePurpose = schoolCode ? 'password_reset' : 'sign_in';

  const claim = await claimAuthChallenge(input.challengeId, input.code, purpose);
  if (claim.status === 'refused') return { ok: false, message: claim.error };

  if (!(await consumeAuthChallenge(input.challengeId, purpose))) {
    return { ok: false, message: 'That code has already been used. Ask for a new one.' };
  }

  return signInWithProvedCode({
    userId: claim.userId,
    firstPassword: schoolCode,
    deviceId,
    deviceLabel: input.deviceLabel,
    platform: input.platform,
    reason: schoolCode ? "App first sign-in by the school's OTP" : 'App sign-in by code',
  });
}

/**
 * A code has been proved and spent: turn it into a session.
 *
 * Shared by the code screen and by the password field, which takes the
 * school's OTP for a login that has no password yet (2026-12-05). Both have
 * already claimed and consumed the challenge; what is left is the same for
 * either.
 */
async function signInWithProvedCode(input: {
  userId: string;
  /** The school's OTP for a login still waiting for its first password. */
  firstPassword: boolean;
  deviceId: string | null;
  deviceLabel?: string | null;
  platform?: string | null;
  /** What `login_events` will say this was. */
  reason: string;
}): Promise<MobileSignIn> {
  const { deviceId } = input;
  const admin = createAdminClient();

  // Any other reset code still live for this login must not stay usable once
  // one has been spent — as in `completePasswordReset`.
  if (input.firstPassword) {
    const nowIso = new Date().toISOString();
    await admin
      .from('password_reset_challenges')
      .update({ expires_at: nowIso })
      .eq('user_id', input.userId)
      .eq('purpose', 'password_reset')
      .is('consumed_at', null)
      .gt('expires_at', nowIso);
  }

  const { data: account } = await admin
    .from('profiles')
    .select('email, is_active')
    .eq('id', input.userId)
    .maybeSingle();

  if (!account?.email) {
    return { ok: false, message: 'This account cannot be signed into with a code.' };
  }

  const email = account.email;

  if (!account.is_active) {
    await recordLogin({
      email,
      status: 'locked',
      reason: 'Account deactivated (app code)',
      deviceId,
    });
    return {
      ok: false,
      message: 'This account has been deactivated. Contact your administrator.',
    };
  }

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email,
  });

  if (linkError || !link?.properties?.hashed_token) {
    await recordLogin({
      email,
      status: 'failed',
      reason: 'Could not mint a session (app code)',
      deviceId,
    });
    return { ok: false, message: 'Could not complete the sign-in. Please try again.' };
  }

  const supabase = tokenlessClient();
  const { data, error } = await supabase.auth.verifyOtp({
    type: 'email',
    token_hash: link.properties.hashed_token,
  });

  if (error || !data.session || !data.user) {
    await recordLogin({
      email,
      status: 'failed',
      reason: 'Session exchange refused (app code)',
      deviceId,
    });
    return { ok: false, message: 'Could not complete the sign-in. Please try again.' };
  }

  return finishMobileSignIn({
    supabase,
    session: data.session,
    userId: data.user.id,
    email,
    deviceId,
    deviceLabel: input.deviceLabel,
    platform: input.platform,
    reason: input.reason,
  });
}

/* -------------------------------------------------------------------------- */
/* What both ways in share                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Everything a sign-in does once the credential has been accepted.
 *
 * Shared by the password path and the code path on purpose rather than by
 * coincidence: the checks below are about what an account may DO, and a code
 * that proves a mobile number has proved nothing about that. A second copy of
 * them would be a second place for the operator refusal or the deactivated
 * check to go missing, and both fail silently when they do — by letting
 * somebody in.
 */
async function finishMobileSignIn(input: {
  /** The client holding the session, so a refusal can put it back. */
  supabase: ReturnType<typeof tokenlessClient>;
  session: Session;
  userId: string;
  email: string;
  deviceId: string | null;
  deviceLabel?: string | null;
  platform?: string | null;
  schoolCode?: string | null;
  /** What `login_events` will say this was. */
  reason: string;
}): Promise<MobileSignIn> {
  const { supabase, session, userId, email, deviceId, schoolCode, reason } = input;
  const admin = createAdminClient();

  const { data: profile } = await admin
    .from('profiles')
    .select('id, email, full_name, phone, avatar_url, role, school_id, is_active')
    .eq('id', userId)
    .maybeSingle();

  const refuse = async (why: string, message: string): Promise<MobileSignIn> => {
    // 'local': discard only the session this attempt just minted. The
    // supabase-js default ('global') would revoke every session the person
    // holds — their other phones and the web included — for a refused try.
    await supabase.auth.signOut({ scope: 'local' });
    await recordLogin({ email, status: 'failed', schoolCode, reason: why, deviceId });
    return { ok: false, message };
  };

  if (profile && !profile.is_active) {
    // 'global' on purpose: the account is closed, so every session it still
    // holds goes with it.
    await supabase.auth.signOut({ scope: 'global' });
    await recordLogin({
      email,
      status: 'locked',
      schoolCode,
      reason: 'Account deactivated (app)',
      deviceId,
    });
    return {
      ok: false,
      message: 'This account has been deactivated. Contact your administrator.',
    };
  }

  /*
    The operator door has no phone screen behind it. Refusing by name beats
    signing somebody in and landing them on an empty app, which is what a silent
    `landingFor('super_admin')` would have done here.
  */
  if (profile?.role === 'super_admin') {
    return refuse(
      'Operator in the app',
      'Platform administrators sign in on the web console, not in the app.',
    );
  }

  const account: MobileAccount = {
    id: userId,
    email: profile?.email ?? email,
    fullName: profile?.full_name ?? null,
    phone: profile?.phone ?? null,
    avatarUrl: profile?.avatar_url ?? null,
  };

  const [doors, hold] = await Promise.all([
    listDoors(userId, null).catch(() => [] as Door[]),
    passwordHold(userId),
  ]);

  if (doors.length === 0) {
    /*
      No doors AND no `school_id` is the FIRST-ADMINISTRATOR state, not a
      withdrawn one.

      `signIn` on the web treats the pair exactly so: `if (!profile?.school_id)
      return settle(landingFor(profile?.role, null))`, and `landingFor` answers
      `/setup`, where `createSchool` makes the tenant. The app has no school
      wizard and is not getting one — creating a school is a long form with a
      logo upload and an academic calendar in it — so it still refuses.

      What it must not do is say "ask your administrator" to the person who IS
      the administrator, which is who reads this: a brand-new tenant's first
      login, told by the app that their account is the problem. Name the screen
      that does the job instead. The sentence is kept honest for the other
      reader of the same state too — a profile that was never attached — by
      answering with both halves.
    */
    if (!profile?.school_id) {
      return refuse(
        'No school on the profile, setup is a web screen (app)',
        'No school is set up on this account yet. A new school is created in the browser — ' +
          'sign in on a computer to set it up. If somebody else runs your school, ask them to ' +
          'add you to it.',
      );
    }

    return refuse(
      'Account belongs to no school (app)',
      'This account is not attached to any school yet. Ask your administrator.',
    );
  }

  const settle = async (why: string) => {
    await Promise.all([
      recordLogin({ email, status: 'success', schoolCode, reason: why, deviceId }),
      touchMobileDevice(session.access_token, deviceId, input.deviceLabel, input.platform),
    ]);
  };

  if (doors.length === 1) {
    const entered = await enterDoor(userId, doors[0], sessionIdFromToken(session.access_token));
    if (!entered.ok) {
      return refuse(
        'Could not enter (app)',
        'Your access to that school has been withdrawn. Ask your administrator.',
      );
    }

    await settle(reason);
    return {
      ok: true,
      needsDoor: false,
      session: asMobileSession(session),
      account,
      door: asMobileDoor(doors[0]),
      doors: doors.map(asMobileDoor),
      mustChangePassword: hold !== null,
      firstPassword: hold === 'first',
    };
  }

  await settle(`${reason}, choosing between doors`);
  return {
    ok: true,
    needsDoor: true,
    session: asMobileSession(session),
    account,
    doors: doors.map(asMobileDoor),
    mustChangePassword: hold !== null,
    firstPassword: hold === 'first',
  };
}

/**
 * Put this phone in the school's device list.
 *
 * `touchDevice` in `@/lib/audit` cannot be used here, and the way it fails is
 * the interesting part: `touch_device` returns early when `auth.uid()` is null,
 * and that helper calls it through the COOKIE client — which on a request from
 * a phone carries no session at all. It would have succeeded, written nothing,
 * and left "Sign out of every device" with no row to sign out of.
 *
 * So it is called as the session that was just minted, and after the door has
 * been entered: the row's `school_id` comes from `current_school_id()`, which
 * only knows the answer once `session_identity` has been written.
 *
 * Best-effort throughout. A device list is a convenience, and nothing about it
 * is worth refusing a sign-in over.
 */
async function touchMobileDevice(
  accessToken: string,
  deviceId: string | null,
  label: string | null | undefined,
  platform: string | null | undefined,
): Promise<void> {
  if (!deviceId) return;

  try {
    const { error } = await userClient(accessToken).rpc('touch_device', {
      p_device_id: deviceId,
      p_label: label ?? 'VisionBitz app',
      p_platform: platform ?? null,
      p_ip: null,
      p_user_agent: label ?? 'VisionBitz app',
    });
    if (error) console.error('[mobile-auth] touch_device failed:', error.message);
  } catch (error) {
    console.error('[mobile-auth] touch_device threw:', error);
  }
}

/**
 * A deactivated account loses its SESSIONS, not merely this answer.
 *
 * ── The hole this closes ───────────────────────────────────────────────────
 * On the browser, deactivation takes effect on the next click: the middleware
 * re-reads `profiles.is_active` on every request and signs the account out
 * where it stands (`src/lib/supabase/middleware.ts`). Nothing equivalent was
 * ever true of the phone. The app's own refresh cycle hands
 * `supabase_flutter`'s refresh token straight to GoTrue, which knows nothing
 * about `is_active`, and RLS is no backstop either — `active_role()` falls back
 * to `profiles.role` with no activity test, so `is_school_admin()` still
 * answers true for a deactivated admin. The only two things that ever ended an
 * app session were the person tapping Sign out and a refresh token GoTrue
 * itself had retired. A sacked clerk's phone kept reading and writing the
 * school's data indefinitely.
 *
 * So the rule is enforced here rather than merely reported: the first request
 * this token makes after the switch was flipped revokes every session the
 * account holds, globally, and the next refresh — on this phone and on any
 * other device — is answered with a dead token. That is the same ending the
 * browser gets, arrived at from the one side the phone cannot ignore.
 *
 * ── Why `global` ───────────────────────────────────────────────────────────
 * Deactivation is a statement about the ACCOUNT, not about one device. A
 * local-scope logout would retire exactly the token that happened to call in
 * and leave the tablet in the staff room signed in.
 *
 * Best-effort and never thrown: the refusal above it is already correct, and a
 * revocation that could not be delivered is retried on the next request this
 * token makes — which, for an app that polls its session on every resume, is
 * soon.
 */
async function revokeDeactivated(
  admin: ReturnType<typeof createAdminClient>,
  accessToken: string,
  where: string,
): Promise<void> {
  try {
    const { error } = await admin.auth.admin.signOut(accessToken, 'global');
    if (error) console.error(`[mobile-auth] could not revoke a deactivated account (${where}):`, error.message);
  } catch (error) {
    console.error(`[mobile-auth] revoking a deactivated account threw (${where}):`, error);
  }
}

/**
 * Who is this token, and what may they do?
 *
 * The app calls it on every cold start, after `supabase_flutter` has refreshed
 * whatever it had in secure storage. A refresh keeps the `session_id` claim, so
 * the door entered last week is still this session's door and the answer below
 * says so — which is what lets the app open on the right home screen without
 * asking anybody anything.
 */
export async function mobileSessionState(accessToken: string): Promise<
  | { ok: false; reason: MobileRefusal; message: string }
  | {
      ok: true;
      account: MobileAccount;
      doors: MobileDoor[];
      /** The door this session currently stands in, if it has entered one. */
      active: MobileDoor | null;
      /** See the note under `MobileSignIn`. */
      mustChangePassword: boolean;
      /** See the note under `MobileSignIn`. */
      firstPassword: boolean;
    }
> {
  const admin = createAdminClient();

  const { data: claimed, error } = await admin.auth.getUser(accessToken);
  if (error || !claimed.user) {
    return { ok: false, reason: 'expired', message: 'Your session has expired.' };
  }

  const userId = claimed.user.id;

  const [{ data: profile }, doors, hold] = await Promise.all([
    admin
      .from('profiles')
      .select('id, email, full_name, phone, avatar_url, is_active')
      .eq('id', userId)
      .maybeSingle(),
    listDoors(userId, null).catch(() => [] as Door[]),
    passwordHold(userId),
  ]);

  if (profile && !profile.is_active) {
    await revokeDeactivated(admin, accessToken, 'session state');
    return {
      ok: false,
      reason: 'deactivated',
      message: 'This account has been deactivated. Contact your school office.',
    };
  }

  /*
    Where this session currently STANDS, asked as the session itself.

    `my_session_context()` resolves `auth.uid()` and the `session_id` claim out
    of the caller's own token, so it has to be called with that token rather
    than with the service role — hence the second client. Its `is_pinned` is the
    answer that matters here: `true` means a `session_identity` row exists and
    this session has entered a door, `false` means it is resolving through the
    profile fallback and the app should ask which school. Reading the table
    directly would have said the same thing with the service role, but the
    generated types do not carry `session_identity` — no client is meant to
    select from it (0343 leaves it RLS-on with no policy).
  */
  const { data: context } = await userClient(accessToken).rpc('my_session_context');
  const identity = context?.[0];

  /**
   * The door itself, not a description of one.
   *
   * This used to answer `{ schoolId, role }`, and the app feeds whatever is
   * here straight to `Door.fromJson` — a parser that requires `kind` to be one
   * of the door kinds and answers null for anything else. There was no `kind`
   * in the payload at all, and `role` is 'admin' / 'staff' / 'parent', which is
   * a role and not a kind. So EVERY parse came back null: the app's `activeDoor`
   * was always null, `mustChooseDoor` (`doors.length > 1 && activeDoor == null`)
   * was therefore always true, and the one person the whole door model exists
   * for — a teacher whose own child attends the school she teaches at — was put
   * through "Choose a workspace" on every single cold start, while this route
   * knew perfectly well which door she was pinned to and was trying to say so.
   *
   * Resolved out of the list already in hand rather than assembled here, so the
   * active door and its entry in `doors` are the same object by construction:
   * the app compares them (`sameAs`) to tick the current one.
   *
   * The role picks the kind when a school offers more than one way in, and when
   * it offers exactly one that door IS where a pinned session stands — which is
   * also the only honest answer for a student door, whose session role is
   * 'parent' because `activate_membership` writes the coarse role (see
   * `enter-door.ts`). A pinned session whose school no longer yields any door
   * resolves to null, and that person really does have to choose again.
   */
  const pinnedSchoolId = identity?.is_pinned === true ? (identity.school_id ?? null) : null;
  const atSchool = pinnedSchoolId
    ? doors.filter((door) => door.schoolId === pinnedSchoolId)
    : [];
  const kindOfRole: DoorKind = identity?.role === 'parent' ? 'parent' : 'staff';
  const active =
    atSchool.find((door) => door.kind === kindOfRole) ??
    (atSchool.length === 1 ? atSchool[0] : null);

  return {
    ok: true,
    account: {
      id: userId,
      email: profile?.email ?? claimed.user.email ?? null,
      fullName: profile?.full_name ?? null,
      phone: profile?.phone ?? null,
      avatarUrl: profile?.avatar_url ?? null,
    },
    doors: doors.map(asMobileDoor),
    active: active ? asMobileDoor(active) : null,
    mustChangePassword: hold !== null,
    firstPassword: hold === 'first',
  };
}

/**
 * Walk through one of the doors this token's owner holds.
 *
 * The body names a school and a kind, and nothing else: the door itself is
 * rebuilt from `listDoors` so a crafted request can only ever pick from what
 * this person actually has. That is the same rule the web chooser follows — the
 * client chooses between doors, it does not describe one.
 */
export async function mobileEnterDoor(
  accessToken: string,
  schoolId: string,
  kind: DoorKind,
): Promise<
  { ok: false; reason?: MobileRefusal; message: string } | { ok: true; door: MobileDoor }
> {
  const admin = createAdminClient();

  const { data: claimed, error } = await admin.auth.getUser(accessToken);
  if (error || !claimed.user) {
    return { ok: false, reason: 'expired', message: 'Your session has expired.' };
  }

  /*
    Is this account still allowed in at all?

    It was not asked here, and this is a WRITE — it pins the session to a
    school — so it was the one mobile route that let a deactivated login change
    something after the switch was flipped. Every other door in the system asks:
    the middleware on every browser request, `signIn` and `finishMobileSignIn`
    before they hand back a session, `mobileSessionState` on every cold start.
    One more round trip on a door switch, which happens once in a session at
    most, is not a price worth arguing about.
  */
  const { data: profile } = await admin
    .from('profiles')
    .select('is_active')
    .eq('id', claimed.user.id)
    .maybeSingle();

  if (profile && !profile.is_active) {
    await revokeDeactivated(admin, accessToken, 'enter door');
    return {
      ok: false,
      reason: 'deactivated',
      message: 'This account has been deactivated. Contact your school office.',
    };
  }

  const doors = await listDoors(claimed.user.id, null).catch(() => [] as Door[]);
  const door = doors.find((candidate) => candidate.schoolId === schoolId && candidate.kind === kind);

  if (!door) return { ok: false, message: 'That school is no longer available to you.' };

  const entered = await enterDoor(claimed.user.id, door, sessionIdFromToken(accessToken));
  if (!entered.ok) {
    return { ok: false, message: 'Your access to that school has been withdrawn.' };
  }

  return { ok: true, door: asMobileDoor(door) };
}
