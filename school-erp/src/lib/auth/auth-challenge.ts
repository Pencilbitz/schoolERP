import 'server-only';

import { randomUUID } from 'node:crypto';

import {
  codeWentTo,
  maskEmail,
  parseIdentifier,
  type ParsedIdentifier,
} from '@/lib/auth/identifier';
import {
  deliverableEmail,
  findCodeAccounts,
  supabaseRecipientLookup,
  unmatchedHint,
} from '@/lib/auth/code-recipient';
import { passwordHold } from '@/lib/auth/issued-password';
import {
  RESET_CODE_TTL_MINUTES,
  RESET_MAX_ATTEMPTS,
  RESET_MAX_REQUESTS_PER_WINDOW,
  hashResetSecret,
  mintResetCode,
  resetExpiryFrom,
  resetSecretsMatch,
  resetWindowStart,
  unmatchableHash,
} from '@/lib/auth/reset-code';
import { candidateEmails } from '@/lib/auth/candidates';
import { otpEmailAddress } from '@/features/accounts/schema';
import { sendEmail } from '@/lib/messaging/send';
import { createAdminClient } from '@/lib/supabase/server';
import type { Database } from '@/types/database';
import {
  AUTH_CODE_PURPOSE,
  authCodeEmailBody,
  authCodeEmailSubject,
  activationEmailBody,
  activationEmailSubject,
  type AuthCodePortal,
} from '@/features/auth/otp-template';

/**
 * One code, sent to a person, proved once — whatever it is then used for.
 *
 * -- Why this is a library and not part of either action ---------------------
 * There are two screens that send somebody a six-digit code: `/forgot-password`
 * and the "sign in with a code" half of `/login`. Both are `'use server'`
 * modules, which may export nothing but async functions, so anything they share
 * has to live somewhere else or be written twice.
 *
 * Written twice is the thing to avoid. What is actually in here is not "send an
 * email" — it is the peppered hash, the five-attempt ceiling taken with a
 * compare-and-set so parallel guesses are not free, the three-per-quarter-hour
 * limit counted on the DESTINATION rather than the account, and the void
 * challenge that makes an identifier matching nobody indistinguishable from one
 * that does. A second copy of those is where the next hole opens, and it would
 * open quietly: every one of them fails silently when it is wrong.
 *
 * What the callers keep is what differs — what a proved code BUYS. A password
 * reset gets a single-use ticket; a sign-in gets a session. That is a decision
 * about authority, and it belongs beside the code that grants it.
 *
 * -- Where a code goes (2026-12-18) ------------------------------------------
 * Always to the email address on the person's own record, never by SMS, and
 * whatever they typed to name themselves — see `@/lib/auth/code-recipient`.
 */

export type ChallengePurpose = 'password_reset' | 'sign_in';
/** Every code is mailed. Rows written before 2026-12-18 may still say 'sms'. */
export type ChallengeChannel = 'email';

export interface OpenedChallenge {
  challengeId: string;
  channel: ChallengeChannel;
  /** The address it went to, masked: enough to recognise, not enough to learn. */
  hint: string;
  expiresInMinutes: number;
}

export interface ResolvedAccount {
  userId: string;
  /** The login address — synthetic `.local` for most accounts. */
  email: string | null;
  phone: string | null;
  isActive: boolean;
  /** The real address on the record a code goes to, or null when there is none. */
  deliverTo: string | null;
}

/** The refusal for a login whose record holds no address a code can go to. */
export const NO_EMAIL_ON_RECORD =
  "There's no email address on your record, so we can't send you a code. " +
  'Ask your school office to reset your password.';

export type OpenOutcome =
  /** A code is on its way — or the identifier matched nobody and it is not. */
  | { status: 'sent'; challenge: OpenedChallenge }
  | { status: 'refused'; error: string; field?: 'identifier' }
  /**
   * The account belongs to no school, so no tenant gateway can carry anything
   * for it. What to do about that differs by purpose — a reset can fall back to
   * the mailed recovery link, a sign-in cannot — so it is handed back rather
   * than decided here.
   */
  | { status: 'no-school'; account: ResolvedAccount }
  /**
   * The identifier is linked to more than one school and the caller asked to
   * be told rather than have one picked. Nothing was sent: the caller shows
   * these and asks again with the chosen one as `hostSchoolId`.
   */
  | { status: 'choose-school'; schools: { id: string; name: string }[] };

/**
 * One sentence for three different refusals: no such challenge, the wrong code,
 * and a code that has already been spent.
 *
 * They are distinguishable to the server and must not be to the caller — "no
 * such challenge" would confirm that a challenge id was guessed wrongly rather
 * than that the code was, and "already used" tells an attacker holding a stolen
 * code that they are too late rather than that they are wrong.
 */
export const WRONG_CODE = 'That code is incorrect or has expired.';

/* -------------------------------------------------------------------------- */
/* Finding the person                                                         */
/* -------------------------------------------------------------------------- */

type Resolution =
  | { kind: 'found'; account: ResolvedAccount }
  | { kind: 'none' }
  /** Several logins answer to this, none with an address a code can go to. */
  | { kind: 'unreachable' }
  /** Several people answer to this. Refused rather than guessed. */
  | { kind: 'ambiguous'; userIds: string[] };

type Admin = ReturnType<typeof createAdminClient>;

/**
 * On a school's subdomain, only that school's people count (2026-12-10).
 *
 * The address names the school, so somebody typing a number there means an
 * account AT that school. Searching the whole platform meant a number that
 * belonged to another school was found anyway and sent a code through that
 * other school's gateway, from a screen branded with this one. Filtering to
 * active members of the host school fixes that, and also settles the common
 * "ambiguous" case where the same parent has a login at two schools.
 *
 * No host school (the bare domain, the mobile app) keeps the platform-wide
 * search: nothing there says which school is meant.
 */
async function membersOfSchool(
  admin: Admin,
  userIds: string[],
  hostSchoolId: string | null,
  portal: AuthCodePortal | null = null,
): Promise<Set<string> | null> {
  if (!hostSchoolId) return null;
  if (userIds.length === 0) return new Set();

  let query = admin
    .from('school_members')
    .select('user_id')
    .eq('school_id', hostSchoolId)
    .eq('is_active', true)
    .in('user_id', userIds);
  // A choice of "Parent" or "Staff" at one school, when the same number has a
  // login on each side of it there.
  if (portal === 'parent') query = query.eq('coarse_role', 'parent');
  if (portal === 'staff') query = query.in('coarse_role', ['admin', 'staff']);

  const { data } = await query;

  return new Set((data ?? []).map((row) => row.user_id as string));
}

/**
 * The login the typed identifier names, and the address a code for it goes to.
 *
 * Found the way password sign-in finds it — an address, a mobile number, or a
 * username — by `findCodeAccounts`, then narrowed to the school the address
 * names. A number belongs to the PERSON, not to a tenant, so with no school
 * named the search is platform-wide and the answer must be unique.
 *
 * -- Several matches -----------------------------------------------------------
 * A login whose record holds no address is set aside when another match has
 * one: nothing could reach it anyway, and a code only ever goes to the matched
 * login's own mailbox, so setting it aside opens nothing for anybody. What is
 * left and is still more than one is refused, or offered as a choice of school,
 * rather than guessed: 0316 mints one login per relation, so it is rare — a
 * landline typed onto two guardians years ago — and choosing wrongly signs
 * somebody into a login that is not the one they meant.
 */
async function resolveAccount(
  admin: Admin,
  identifier: ParsedIdentifier,
  hostSchoolId: string | null,
  portal: AuthCodePortal | null,
): Promise<Resolution> {
  let accounts = await findCodeAccounts(supabaseRecipientLookup(admin), identifier, hostSchoolId);

  const inSchool = await membersOfSchool(
    admin,
    accounts.map((account) => account.userId),
    hostSchoolId,
    portal,
  );
  if (inSchool) accounts = accounts.filter((account) => inSchool.has(account.userId));
  if (accounts.length === 0) return { kind: 'none' };

  const reachable = accounts.filter((account) => account.deliverTo);
  if (reachable.length === 0 && accounts.length > 1) return { kind: 'unreachable' };

  const pool = reachable.length > 0 ? reachable : accounts;
  if (pool.length > 1) return { kind: 'ambiguous', userIds: pool.map((account) => account.userId) };
  return { kind: 'found', account: pool[0] };
}

/**
 * Every school any of these accounts is an active member of, by name.
 *
 * For the app's school chooser (2026-12-10): a phone has no subdomain to name
 * the school, so when a number is linked to several the person picks one and
 * the code goes out through that school only.
 */
async function schoolsLinkedTo(
  admin: Admin,
  userIds: string[],
  onlySchoolId: string | null = null,
): Promise<{ id: string; name: string }[]> {
  if (userIds.length === 0) return [];

  let query = admin
    .from('school_members')
    .select('school_id, coarse_role')
    .in('user_id', userIds)
    .eq('is_active', true);
  // On a subdomain the choice is only ever about THAT school's sides.
  if (onlySchoolId) query = query.eq('school_id', onlySchoolId);
  const { data: members } = await query;

  // One option per school AND side — a number that is a parent's login and a
  // teacher's login at the same school is two choices there, not one.
  const pairs = new Map<string, { schoolId: string; portal: AuthCodePortal }>();
  for (const m of members ?? []) {
    const portal = portalFor(m.coarse_role as string);
    pairs.set(`${m.school_id}:${portal}`, { schoolId: m.school_id as string, portal });
  }
  if (pairs.size === 0) return [];

  const ids = Array.from(new Set(Array.from(pairs.values()).map((p) => p.schoolId)));
  const { data: schools } = await admin.from('schools').select('id, name').in('id', ids);
  const nameOf = new Map((schools ?? []).map((s) => [s.id as string, s.name as string]));

  const perSchool = new Map<string, number>();
  for (const p of pairs.values()) perSchool.set(p.schoolId, (perSchool.get(p.schoolId) ?? 0) + 1);

  return Array.from(pairs.values())
    .filter((p) => nameOf.has(p.schoolId))
    .map((p) => {
      const name = nameOf.get(p.schoolId) as string;
      // The side is named only where it is what tells two rows apart; a plain
      // school id stays the answer everywhere else.
      return (perSchool.get(p.schoolId) ?? 0) > 1
        ? {
            id: `${p.schoolId}:${p.portal}`,
            name: `${name} · ${p.portal === 'parent' ? 'Parent' : 'Staff'}`,
          }
        : { id: p.schoolId, name };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * A chooser answer back into a school and, when it named one, a side:
 * `"<schoolId>"` or `"<schoolId>:parent"` / `"<schoolId>:staff"`.
 */
export function parseSchoolChoice(
  raw: string | null | undefined,
): { schoolId: string; portal: AuthCodePortal | null } | null {
  if (!raw) return null;
  const [schoolId, side] = raw.split(':');
  if (!/^[0-9a-f-]{36}$/i.test(schoolId)) return null;
  return {
    schoolId,
    portal: side === 'parent' || side === 'staff' ? side : null,
  };
}

/**
 * Which school the message goes out from.
 *
 * The school in the ADDRESS wins when the person belongs to it, because that is
 * the school they were looking at when they asked; otherwise their oldest
 * active membership, which for the overwhelming majority is their only one.
 *
 * Null means the account belongs to no school at all — a platform operator, or
 * an administrator whose first-run setup never finished.
 */
async function schoolForUser(
  admin: Admin,
  userId: string,
  hostSchoolId: string | null,
  portal: AuthCodePortal | null = null,
): Promise<{ id: string; name: string; portal: AuthCodePortal } | null> {
  const { data: members } = await admin
    .from('school_members')
    .select('school_id, coarse_role, created_at')
    .eq('user_id', userId)
    .eq('is_active', true)
    .order('created_at', { ascending: true });

  if (!members || members.length === 0) return null;

  // On a subdomain the code goes out through THAT school or not at all — never
  // quietly through some other school the person also belongs to.
  const member = hostSchoolId
    ? members.find(
        (m) =>
          m.school_id === hostSchoolId && (!portal || portalFor(m.coarse_role) === portal),
      )
    : members[0];
  if (!member) return null;

  const { data: school } = await admin
    .from('schools')
    .select('id, name')
    .eq('id', member.school_id)
    .maybeSingle();

  return school
    ? { id: school.id, name: school.name, portal: portalFor(member.coarse_role) }
    : null;
}

/**
 * Which side of the school this membership is: the Parent Portal for a parent,
 * the Staff Portal for admin and staff. It names the chooser's options and who
 * the message log says a code was for.
 *
 * Read off the membership in the school the code is for, not off the profile,
 * because one person can be a teacher in one school and a parent in another.
 */
function portalFor(coarseRole: string | null | undefined): AuthCodePortal {
  return coarseRole === 'parent' ? 'parent' : 'staff';
}

async function portalForMember(
  admin: Admin,
  userId: string,
  schoolId: string,
): Promise<AuthCodePortal> {
  const { data } = await admin
    .from('school_members')
    .select('coarse_role')
    .eq('user_id', userId)
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  return portalFor(data?.coarse_role);
}

/**
 * The OTP the school sent a login it has just created, if it is still usable
 * (2026-12-05).
 *
 * Only for a login still waiting for its first password (`passwordHold` is
 * 'first'): once its owner has chosen one, the school's code is an ordinary
 * reset code and stays out of the sign-in screen. Matched on the address a
 * code for this login goes to now — `sendSetPasswordCode` mails the school's
 * code to that same address on the record — so "Resend" goes back to the same
 * place. A code whose five guesses are spent is passed over, and the caller
 * sends a fresh sign-in code instead.
 */
async function liveSchoolCode(
  admin: Admin,
  userId: string,
  deliverTo: string,
  now: Date,
): Promise<{ id: string } | null> {
  if ((await passwordHold(userId)) !== 'first') return null;

  const { data } = await admin
    .from('password_reset_challenges')
    .select('id, channel, destination, attempts')
    .eq('user_id', userId)
    .eq('purpose', 'password_reset')
    .is('consumed_at', null)
    .gt('expires_at', now.toISOString())
    .order('created_at', { ascending: false })
    .limit(5);

  const sentTo: ParsedIdentifier = { kind: 'email', value: deliverTo };
  const match = (data ?? []).find(
    (row) => row.attempts < RESET_MAX_ATTEMPTS && codeWentTo(row, sentTo),
  );

  return match ? { id: match.id } : null;
}

/**
 * Whether a challenge is the school's code for a login still waiting for its
 * first password — the one the app's sign-in screen may be holding instead of
 * a sign-in code it asked for (see `openAuthChallenge`, `reuseSchoolCode`).
 *
 * The verify and resend steps ask this to know which purpose to read the row
 * under. Any other reset code answers false and stays a reset code: it buys a
 * ticket, never a session. For this one login the difference is moot — proving
 * the code already buys the right to set the password, and the session it
 * mints is held on "Set your password" until one is set.
 */
export async function isFirstPasswordCode(challengeId: string): Promise<boolean> {
  const admin = createAdminClient();
  // Read under the one purpose it can be (0493): a sign-in challenge, or any
  // other id, finds no row here and stays what it was.
  const { data } = await admin
    .from('password_reset_challenges')
    .select('user_id')
    .eq('id', challengeId)
    .eq('purpose', 'password_reset')
    .maybeSingle();
  if (!data?.user_id) return false;
  return (await passwordHold(data.user_id)) === 'first';
}

/* -------------------------------------------------------------------------- */
/* Sending                                                                    */
/* -------------------------------------------------------------------------- */

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Mail one code to the address on the person's record.
 *
 * `secret: true` is the important argument: without it the body — which IS the
 * code — lands in `message_log.preview`, where every member of the school with
 * the communication module can read it. See the note on `Target.secret`.
 *
 * -- Why this one sends inline, against SCALE-PLAN rule 2 --------------------
 * Every other sender in this product queues: `enqueue` writes the row, the
 * drain delivers it, and the intention survives a deploy mid-flight. That
 * trade is right for a fee reminder and wrong here, because what the queue
 * costs is TIME. `enqueue`'s kick is throttled to one in three seconds, and a
 * firing that loses the throttle waits for the five-minute schedule behind it
 * — so a code can be queued durably and still arrive long after the person
 * staring at the code box has given up and telephoned the school. A login code
 * that is late is not a late message; it is a login that does not work.
 *
 * The usual argument for the queue also does not apply. It defends FAN-OUT:
 * four hundred rows where a torn-down invocation loses the three hundred it
 * had not reached yet, with nothing recording that they were meant. This is
 * one message, to one destination, inside a request whose own answer is "a
 * code is on its way" — if it dies, the caller is told, nothing is half-sent,
 * and the person presses the button again.
 *
 * And `secret: true` has no spelling in the queue: `OutboxMessage` carries no
 * such flag and the drain sets none, so a queued code would land in
 * `message_log.preview` — the hole 0491 closed, which is how a clerk reads the
 * principal's code out of the communication log.
 *
 * So this file belongs on the ALLOWED list in `scripts/ci/outbox-only.mjs` as
 * an exception with a reason, not as debt waiting for a session to clear it.
 * Please leave it inline.
 */
async function deliverCode(
  school: {
    schoolId: string;
    schoolName: string;
    portal: AuthCodePortal;
    /**
     * Whose account the code opens — written on the log row as who it was FOR
     * (0517), so the console can name the person instead of showing a bare
     * number. Never shown to whoever asked for the code: it goes to the log,
     * which only the school and the platform read.
     */
    userId: string | null;
  },
  purpose: ChallengePurpose,
  destination: string,
  code: string,
): Promise<{ status: 'sent' | 'failed' | 'skipped'; detail: string }> {
  const target = {
    schoolId: school.schoolId,
    purpose: AUTH_CODE_PURPOSE[purpose], secret: true,
    recipientProfileId: school.userId,
    // The parent portal is a guardian's by definition. The staff portal also
    // serves students, so it names no kind rather than guess the wrong one.
    recipientKind: school.portal === 'parent' ? ('guardian' as const) : null,
  };

  const body = authCodeEmailBody(purpose, code, school.schoolName, RESET_CODE_TTL_MINUTES);
  const outcome = await sendEmail(
    target,
    destination,
    authCodeEmailSubject(purpose, code),
    `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(body)}</pre>`,
    body,
  );
  return { status: outcome.status, detail: outcome.detail };
}

/* -------------------------------------------------------------------------- */
/* Opening a challenge                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Resolve an identifier, mint a code, store it hashed, and mail it to the
 * address on that person's record.
 *
 * Every refusal this can produce is a sentence somebody can act on, EXCEPT the
 * one it deliberately never produces: whether the identifier matched an
 * account. An unknown one gets a challenge row with `user_id` null, a real
 * challenge id, and a screen identical to the real thing — down to a masked
 * address in the shape a real one has (`unmatchedHint`) — so neither of these
 * pages can be used to test ten thousand mobile numbers for which of them
 * belong to a family at a school.
 *
 * Two refusals do say that a login exists, and are given anyway because the
 * person reading them is owed a way forward: a deactivated login, and one whose
 * record holds no email address (2026-12-18: there is nowhere else a code can
 * go, so the answer is the school office).
 *
 * Delivery failures ARE reported, which is a considered exception rather than
 * an oversight: a school whose mail is not working otherwise leaves somebody
 * at a code box that will never accept anything, with no error anywhere that an
 * administrator could act on.
 */
export async function openAuthChallenge(options: {
  purpose: ChallengePurpose;
  rawIdentifier: string;
  hostSchoolId: string | null;
  /**
   * A sign-in for a login the school has just created answers with the OTP the
   * school already sent, rather than sending another. The app's sign-in screen
   * asks for this; see the branch below.
   */
  reuseSchoolCode?: boolean;
  /**
   * With no `hostSchoolId`: when the identifier is linked to more than one
   * school, answer `choose-school` instead of refusing or picking the oldest.
   * Only callers that can show a chooser ask for this (the app, from the
   * version that has one); older clients keep the old answer.
   */
  offerSchools?: boolean;
  /** With `hostSchoolId`: only that side of the school (chooser's answer). */
  hostPortal?: AuthCodePortal | null;
}): Promise<OpenOutcome> {
  const { purpose, rawIdentifier, hostSchoolId } = options;
  const hostPortal = hostSchoolId ? (options.hostPortal ?? null) : null;
  const identifier = parseIdentifier(rawIdentifier);

  if (!identifier.value) {
    return {
      status: 'refused',
      field: 'identifier',
      error: 'Enter your mobile number, email or username.',
    };
  }

  const admin = createAdminClient();
  const now = new Date();
  const channel: ChallengeChannel = 'email';

  /*
   * The rate limit, before anything is looked up.
   *
   * Keyed on what was TYPED rather than on the account, and counted before the
   * account is resolved, so it costs the same and behaves the same whether or
   * not anybody is there. Keying it on the account would leave the case it most
   * needs to stop wide open: somebody aiming at a stranger's number or address
   * to fill their inbox all afternoon does not need that account to exist. The
   * address a code actually goes to is counted too, further down.
   *
   * Counted across BOTH purposes (0493) — alternating between the two screens
   * must not buy a second allowance.
   */
  const { count } = await admin
    .from('password_reset_challenges')
    .select('id', { count: 'exact', head: true })
    .eq('destination', identifier.value)
    .gte('created_at', resetWindowStart(now).toISOString());

  if ((count ?? 0) >= RESET_MAX_REQUESTS_PER_WINDOW) {
    return {
      status: 'refused',
      error:
        'Too many codes have been requested for that ' +
        (identifier.kind === 'phone' ? 'number' : identifier.kind === 'email' ? 'address' : 'username') +
        ' just now. Wait fifteen minutes and try again.',
    };
  }

  const resolution = await resolveAccount(admin, identifier, hostSchoolId, hostPortal);

  /*
   * Nobody there: a VOID challenge, and a screen that cannot be told apart.
   *
   * The row is real, the id is real, the next screen is the same screen. Its
   * code hash is random bytes, so no code — including one nobody was ever sent
   * — will ever verify against it. What this buys is that a stranger cannot
   * work through a range of mobile numbers finding out which belong to families
   * at a school, which is a list worth money to exactly the people a school
   * least wants holding one.
   */
  if (resolution.kind === 'none') {
    const voidId = randomUUID();
    const { error } = await admin.from('password_reset_challenges').insert({
      id: voidId,
      user_id: null,
      school_id: null,
      purpose,
      channel,
      destination: identifier.value,
      code_hash: unmatchableHash(),
      expires_at: resetExpiryFrom(now).toISOString(),
    });

    if (error) return { status: 'refused', error: 'That could not be sent. Please try again.' };

    // A REAL id, deliberately. Handing back null here would be the whole tell:
    // the screen would have nothing to post and would have to say so, and the
    // silence this row was written to buy would be spent on the next render.
    return {
      status: 'sent',
      challenge: {
        challengeId: voidId,
        channel,
        hint: unmatchedHint(identifier),
        expiresInMinutes: RESET_CODE_TTL_MINUTES,
      },
    };
  }

  if (resolution.kind === 'unreachable') {
    return { status: 'refused', error: NO_EMAIL_ON_RECORD };
  }

  /*
   * Linked to several schools, and the caller can ask which.
   *
   * Comes after the void branch, so a number nobody has still looks exactly
   * like every other number. A ledger row is written so that asking for the
   * list counts against the same rate limit as asking for a code: otherwise
   * the list would be a free way to look numbers up.
   */
  /*
   * With no school named: offer every school (and side) the number is linked
   * to. On a subdomain — or after a school was picked without a side — only
   * when that school holds two logins for it, a parent's and a staff one, and
   * then only that school's two sides.
   */
  const mayOffer =
    options.offerSchools &&
    !hostPortal &&
    (!hostSchoolId || resolution.kind === 'ambiguous');
  if (mayOffer) {
    const userIds =
      resolution.kind === 'found' ? [resolution.account.userId] : resolution.userIds;
    const schools = await schoolsLinkedTo(admin, userIds, hostSchoolId);

    if (schools.length > 1) {
      const { error } = await admin.from('password_reset_challenges').insert({
        id: randomUUID(),
        user_id: null,
        school_id: null,
        purpose,
        channel,
        destination: identifier.value,
        code_hash: unmatchableHash(),
        expires_at: resetExpiryFrom(now).toISOString(),
      });
      if (error) return { status: 'refused', error: 'That could not be sent. Please try again.' };

      return { status: 'choose-school', schools };
    }
  }

  if (resolution.kind === 'ambiguous') {
    return {
      status: 'refused',
      error:
        identifier.kind === 'phone'
          ? 'That mobile number is on more than one account, so there is no way to tell ' +
            'which you mean. Use your username instead, or ask the school office.'
          : identifier.kind === 'email'
            ? 'That address is on more than one account. Use your username instead, or ask the school office.'
            : 'That username is on more than one account. Ask the school office for help.',
    };
  }

  const { account } = resolution;

  if (!account.isActive) {
    return {
      status: 'refused',
      error: 'This account has been deactivated. Contact your school office.',
    };
  }

  const school = await schoolForUser(admin, account.userId, hostSchoolId, hostPortal);
  if (!school) return { status: 'no-school', account };

  const deliverTo = account.deliverTo;
  if (!deliverTo) return { status: 'refused', error: NO_EMAIL_ON_RECORD };
  const hint = maskEmail(deliverTo);

  /*
   * A login the school has just created already holds a code (2026-12-05).
   *
   * `sendSetPasswordCode` mailed it when the account was made, to the same
   * address on the record a code goes to now, so to the person it is simply
   * "the OTP". The app's sign-in screen takes it: asked for a code, it answers
   * with the school's challenge instead of sending a second one, and
   * `../verify` turns it into a session that is held on "Set your password"
   * until one is chosen — see `mobileSignInWithCode`. No separate activation
   * screen is needed.
   *
   * The answer looks exactly like a fresh send, on purpose: same hint, same
   * minutes (the code's life is topped up to a full window, which also makes
   * that true), and a ledger row so the rate limit counts this request as it
   * counts every other one. Otherwise this branch would say "this number is a
   * login created in the last hour", which is what the void challenge above is
   * there to keep quiet.
   */
  if (purpose === 'sign_in' && options.reuseSchoolCode) {
    const reused = await liveSchoolCode(admin, account.userId, deliverTo, now);

    if (reused) {
      const { error: ledgerError } = await admin.from('password_reset_challenges').insert({
        id: randomUUID(),
        user_id: null,
        school_id: null,
        purpose,
        channel,
        destination: identifier.value,
        code_hash: unmatchableHash(),
        expires_at: resetExpiryFrom(now).toISOString(),
      });
      if (ledgerError) return { status: 'refused', error: 'That could not be sent. Please try again.' };

      await admin
        .from('password_reset_challenges')
        .update({ expires_at: resetExpiryFrom(now).toISOString() })
        .eq('id', reused.id)
        .is('consumed_at', null);

      return {
        status: 'sent',
        challenge: {
          challengeId: reused.id,
          channel,
          hint,
          expiresInMinutes: RESET_CODE_TTL_MINUTES,
        },
      };
    }
  }

  /*
   * The mailbox has a limit of its own.
   *
   * One address can be named by several identifiers — a number, a username,
   * the address itself — and the limit above counts each of them separately.
   * Counted again on where the code actually goes, so naming the same person
   * three ways does not buy three times the mail.
   */
  if (deliverTo !== identifier.value) {
    const { count: mailed } = await admin
      .from('password_reset_challenges')
      .select('id', { count: 'exact', head: true })
      .eq('destination', deliverTo)
      .gte('created_at', resetWindowStart(now).toISOString());

    if ((mailed ?? 0) >= RESET_MAX_REQUESTS_PER_WINDOW) {
      return {
        status: 'refused',
        error:
          'Too many codes have been sent to the email address on your record just now. ' +
          'Wait fifteen minutes and try again.',
      };
    }
  }

  /*
   * Everything this person has outstanding for THIS purpose stops working now.
   *
   * Asking for a new code is how somebody says the last one did not arrive, and
   * leaving the old one live means a code read off a screen twenty minutes ago
   * still opens the account. Expiring rather than deleting keeps the attempt
   * counted against the rate limit, which is the half that matters.
   *
   * Scoped to the purpose so that starting a sign-in does not silently kill a
   * password reset somebody is halfway through.
   */
  await admin
    .from('password_reset_challenges')
    .update({ expires_at: now.toISOString() })
    .eq('user_id', account.userId)
    .eq('purpose', purpose)
    .is('consumed_at', null)
    .gt('expires_at', now.toISOString());

  /*
   * The id is minted HERE rather than by the database, because the code's hash
   * is bound to it — see `hashResetSecret`. Letting Postgres choose would mean
   * inserting a hash of an id that did not exist yet, or a second round trip to
   * go back and fix it.
   */
  const challengeId = randomUUID();
  const code = mintResetCode();

  /*
   * The challenge is filed under the address it goes to, which is where a
   * resend goes and what the mailbox limit counts. When that is not what was
   * typed, a ledger row is filed under what was typed as well — the same row
   * the void branch writes — so the first limit counts this request exactly as
   * it counts one that matched nobody. Without it the limit would bite only for
   * strangers, and three presses would tell the two apart.
   */
  const rows: Database['public']['Tables']['password_reset_challenges']['Insert'][] = [
    {
      id: challengeId,
      user_id: account.userId,
      school_id: school.id,
      purpose,
      channel,
      destination: deliverTo,
      code_hash: hashResetSecret(challengeId, code),
      expires_at: resetExpiryFrom(now).toISOString(),
    },
  ];
  if (deliverTo !== identifier.value) {
    rows.push({
      id: randomUUID(),
      user_id: null,
      school_id: null,
      purpose,
      channel,
      destination: identifier.value,
      code_hash: unmatchableHash(),
      expires_at: resetExpiryFrom(now).toISOString(),
    });
  }

  const { error: insertError } = await admin.from('password_reset_challenges').insert(rows);

  if (insertError) return { status: 'refused', error: 'That could not be sent. Please try again.' };

  const outcome = await deliverCode(
    { schoolId: school.id, schoolName: school.name, portal: school.portal, userId: account.userId },
    purpose,
    deliverTo,
    code,
  );

  /*
   * A failed send keeps its row on purpose.
   *
   * Deleting it would take the attempt back out of the rate-limit count, and a
   * mail service that refuses every message would then be an unlimited number
   * of provider calls — each of which may still be billed. The row is dead
   * weight until its code's lifetime runs out, and then expires.
   */
  if (outcome.status !== 'sent') return { status: 'refused', error: outcome.detail };

  return {
    status: 'sent',
    challenge: { challengeId, channel, hint, expiresInMinutes: RESET_CODE_TTL_MINUTES },
  };
}

/* -------------------------------------------------------------------------- */
/* Sending it again                                                           */
/* -------------------------------------------------------------------------- */

export async function resendAuthCode(
  challengeId: string,
  purpose: ChallengePurpose,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const now = new Date();

  const { data: challenge } = await admin
    .from('password_reset_challenges')
    .select('id, user_id, school_id, channel, destination, purpose, consumed_at')
    .eq('id', challengeId)
    .eq('purpose', purpose)
    .maybeSingle();

  if (!challenge || challenge.consumed_at) {
    return { ok: false, error: 'That code has already been used. Start again.' };
  }

  const { count } = await admin
    .from('password_reset_challenges')
    .select('id', { count: 'exact', head: true })
    .eq('destination', challenge.destination)
    .gte('created_at', resetWindowStart(now).toISOString());

  if ((count ?? 0) >= RESET_MAX_REQUESTS_PER_WINDOW) {
    return {
      ok: false,
      error: 'Too many codes have been requested just now. Wait fifteen minutes and try again.',
    };
  }

  /*
   * Every resend is COUNTED, by writing a row for it — and on BOTH branches.
   *
   * ── What was wrong ───────────────────────────────────────────────────────
   * The count above was taken and then never grown. The real-account branch
   * below only UPDATEs the challenge it already has — a new `code_hash`, a new
   * `expires_at`, `attempts` back to 0 — so `created_at` never moved and no row
   * was ever added. One request stayed one row for ever and the limit never
   * bit. The void branch, meanwhile, DID insert, because it has no row of its
   * own to refresh.
   *
   * That asymmetry cost both halves of what the limit is for:
   *
   *  1. Unlimited billed SMS to any mobile number on file — ask for one code,
   *     then hold Resend. And because each resend also puts `attempts` back to
   *     zero, the five-guess ceiling in `claimAuthChallenge` was uncapped by the
   *     same button.
   *  2. An account-existence oracle, which is precisely what the void challenge
   *     was written to prevent. Press Resend three times: a number nobody holds
   *     is refused ("Too many codes have been requested just now") because its
   *     branch inserts rows, while a real account is never refused at all. The
   *     screens were identical and the BUTTON told them apart.
   *
   * ── What this row is ─────────────────────────────────────────────────────
   * A ledger entry, in exactly the shape the void branch has always written:
   * `user_id` null so nothing resolves through it, `code_hash` random bytes so
   * no code — including this one — can ever verify against it, and the same
   * `destination` the limit counts on. It is not a challenge; it is the record
   * that a message went to that destination inside this window.
   *
   * With it, one request plus two resends is three sends whoever the identifier
   * belongs to, the third is refused on both branches with the same sentence,
   * and the attempt ceiling is back to the 5-per-code the constant promises
   * bounded by 3 codes per quarter hour — the same arithmetic three separate
   * requests have always given.
   */
  const { error: ledgerError } = await admin.from('password_reset_challenges').insert({
    id: randomUUID(),
    user_id: null,
    school_id: null,
    purpose,
    channel: challenge.channel,
    destination: challenge.destination,
    code_hash: unmatchableHash(),
    expires_at: resetExpiryFrom(now).toISOString(),
  });

  /*
   * A ledger row that could not be written refuses the send.
   *
   * The other order — send anyway, count nothing — is the hole above with one
   * more step in it. This is the same trade `openAuthChallenge` makes when its
   * own insert fails, and the same sentence.
   */
  if (ledgerError) return { ok: false, error: 'That could not be sent. Please try again.' };

  /*
   * A void challenge resends nothing and says it did.
   *
   * The same silence the first send kept: if "resend" failed only for
   * identifiers that match nobody, the screen would answer the question the
   * void challenge exists to refuse. The row above is all this branch ever
   * wrote — it has no code to re-mint and nowhere to send one.
   */
  if (!challenge.user_id || !challenge.school_id) return { ok: true };

  const { data: school } = await admin
    .from('schools')
    .select('id, name')
    .eq('id', challenge.school_id)
    .maybeSingle();

  if (!school) return { ok: false, error: 'That code can no longer be sent. Start again.' };

  /*
   * Where it goes is read off the record again, by the rule the first send
   * used, so a code opened before 2026-12-18 — filed under the number it was
   * texted to — goes by email now like every other. The address it was filed
   * under is the fallback for a record that has since lost its own.
   */
  const to =
    (await deliverableEmail(supabaseRecipientLookup(admin), challenge.user_id)) ??
    otpEmailAddress(challenge.destination);
  if (!to) return { ok: false, error: NO_EMAIL_ON_RECORD };

  /*
   * A new code on the same row, and the attempt counter back to zero.
   *
   * Reusing the row rather than minting another keeps the id the screen is
   * already holding valid, which is what makes "Resend" a button rather than a
   * restart. Resetting `attempts` is right for the same reason the new code is:
   * the guesses were spent on a code that never arrived.
   *
   * And it is only affordable because the send above is counted. Zeroing the
   * counter on a resend that cost nothing made the five-guess ceiling in
   * `claimAuthChallenge` into no ceiling at all; with the ledger row it buys
   * five guesses per code and three codes per quarter hour, which is the same
   * bound three separate requests have always had.
   */
  const code = mintResetCode();
  const { error } = await admin
    .from('password_reset_challenges')
    .update({
      code_hash: hashResetSecret(challenge.id, code),
      attempts: 0,
      verified_at: null,
      ticket_hash: null,
      expires_at: resetExpiryFrom(now).toISOString(),
      channel: 'email',
      destination: to,
    })
    .eq('id', challenge.id);

  if (error) return { ok: false, error: 'That could not be sent. Please try again.' };

  const portal = await portalForMember(admin, challenge.user_id, school.id);

  const outcome = await deliverCode(
    { schoolId: school.id, schoolName: school.name, portal, userId: challenge.user_id },
    purpose,
    to,
    code,
  );

  if (outcome.status !== 'sent') return { ok: false, error: outcome.detail };
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* A code the SCHOOL sends: setting up a new login                            */
/* -------------------------------------------------------------------------- */

/**
 * Email a set-password code to an account the school has just created, or to one
 * whose owner needs a new password (2026-12-02; email only since 2026-12-18).
 *
 * The person opens `/activate` from the email, types the address it reached (or
 * their username) and the code, and chooses their own password. Nobody at the
 * school ever sees it. A person with no real address cannot be sent one: the
 * desks refuse OTP mode for them before any login is created or changed (see
 * `otpEmailAddress`), and this answers `skipped` if one slips through.
 *
 * -- What it is, underneath ------------------------------------------------------
 * A `password_reset` challenge, opened for a KNOWN account rather than one found
 * by an identifier. Everything that makes the forgot-password code safe comes
 * with it unchanged: the peppered hash, five guesses, the three-per-quarter-hour
 * limit on the destination, and a ticket, not a session, at the end. The same
 * screen and the same `completePasswordReset` spend it.
 *
 * Never throws, like every sender: account creation has already happened, and
 * a mail server being down must not undo it. The outcome is reported per person.
 */
export interface SetPasswordDelivery {
  status: 'sent' | 'failed' | 'skipped';
  detail: string;
}

export async function sendSetPasswordCode(options: {
  userId: string;
  schoolId: string;
  schoolName: string;
  /** Mailed when it is a real address — a synthetic `.local` one is skipped. */
  email: string | null;
  /** The absolute `/activate` address, for the email. */
  activateUrl: string;
}): Promise<SetPasswordDelivery> {
  const destination = otpEmailAddress(options.email);
  if (!destination) return { status: 'skipped', detail: 'No email address on file.' };

  const admin = createAdminClient();
  const now = new Date();

  /*
   * The limit is checked BEFORE the last code is retired. Checked after, as it
   * first was, a refused resend still expired the code the person already held,
   * leaving them with none at all (seen 2026-12-02).
   *
   * The same limit a stranger at the forgot-password screen is held to, on the
   * same key: three codes to one destination per quarter hour.
   */
  const { count } = await admin
    .from('password_reset_challenges')
    .select('id', { count: 'exact', head: true })
    .eq('destination', destination)
    .gte('created_at', resetWindowStart(now).toISOString());

  if ((count ?? 0) >= RESET_MAX_REQUESTS_PER_WINDOW) {
    return {
      status: 'failed',
      detail: 'Three codes have already gone here in the last 15 minutes. Try again later.',
    };
  }

  // A new code retires the last one, as on the forgot-password screen.
  await admin
    .from('password_reset_challenges')
    .update({ expires_at: now.toISOString() })
    .eq('user_id', options.userId)
    .eq('purpose', 'password_reset')
    .is('consumed_at', null)
    .gt('expires_at', now.toISOString());

  const code = mintResetCode();
  const challengeId = randomUUID();
  const { error } = await admin.from('password_reset_challenges').insert({
    id: challengeId,
    user_id: options.userId,
    school_id: options.schoolId,
    purpose: 'password_reset',
    channel: 'email',
    destination,
    code_hash: hashResetSecret(challengeId, code),
    expires_at: resetExpiryFrom(now).toISOString(),
  });

  if (error) return { status: 'failed', detail: 'The OTP could not be prepared. Try again.' };

  const body = activationEmailBody(
    code,
    options.schoolName,
    destination,
    options.activateUrl,
    RESET_CODE_TTL_MINUTES,
  );
  const outcome = await sendEmail(
    {
      schoolId: options.schoolId,
      purpose: AUTH_CODE_PURPOSE.password_reset,
      secret: true,
      recipientProfileId: options.userId,
    },
    destination,
    activationEmailSubject(code, options.schoolName),
    `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(body)}</pre>`,
    body,
  );

  return outcome.status === 'sent'
    ? { status: 'sent', detail: `OTP emailed. It works for ${RESET_CODE_TTL_MINUTES} minutes.` }
    : { status: outcome.status, detail: outcome.detail };
}

/* -------------------------------------------------------------------------- */
/* Proving it                                                                 */
/* -------------------------------------------------------------------------- */

export type ClaimOutcome =
  | {
      status: 'ok';
      challengeId: string;
      userId: string;
      schoolId: string | null;
      /**
       * The row's `expires_at` as it stood when the code was proved.
       *
       * Handed back because the password-reset flow has a SECOND round trip
       * after this one — prove, then choose — and it needs to know how much of
       * the code's lifetime is left before it decides whether to top the
       * window up. See `resetTicketExpiryFrom`. The sign-in paths finish here
       * and ignore it.
       */
      expiresAt: string;
    }
  | { status: 'refused'; error: string };

/**
 * Spend one attempt and compare the code.
 *
 * Scoped to a PURPOSE, so a code obtained from the reset screen cannot be
 * walked into the sign-in screen. The two send different sentences to the same
 * phone, and somebody talked into reading out "your password reset code" should
 * not thereby have handed over a session.
 */
export async function claimAuthChallenge(
  challengeId: string,
  code: string,
  purpose: ChallengePurpose,
): Promise<ClaimOutcome> {
  const admin = createAdminClient();
  const now = new Date();

  const { data: challenge } = await admin
    .from('password_reset_challenges')
    .select('id, user_id, school_id, code_hash, attempts, expires_at, consumed_at, purpose')
    .eq('id', challengeId)
    .eq('purpose', purpose)
    .maybeSingle();

  if (!challenge || challenge.consumed_at) return { status: 'refused', error: WRONG_CODE };
  if (new Date(challenge.expires_at) <= now) return { status: 'refused', error: WRONG_CODE };

  if (challenge.attempts >= RESET_MAX_ATTEMPTS) {
    return {
      status: 'refused',
      error: 'Too many incorrect codes have been tried. Request a new one.',
    };
  }

  /*
   * The attempt is spent BEFORE the code is compared, and spent atomically.
   *
   * Counting after the comparison means a wrong guess that crashes on the way
   * out is a free guess, and reading the count in one round trip and writing it
   * in another means two guesses fired together both read the same number and
   * both cost one. Six digits is a small enough keyspace that "attempts are
   * free if you send them in parallel" is the whole attack.
   *
   * `eq('attempts', …)` is the compare-and-set: whoever writes second matches
   * no row, and is refused as though they had guessed wrongly — which, for the
   * purpose of a limit on guesses, they have.
   */
  const { data: claimed } = await admin
    .from('password_reset_challenges')
    .update({ attempts: challenge.attempts + 1 })
    .eq('id', challenge.id)
    .eq('attempts', challenge.attempts)
    .select('id');

  if (!claimed || claimed.length === 0) return { status: 'refused', error: WRONG_CODE };

  const offered = hashResetSecret(challenge.id, code);

  // A void challenge lands here too, and its stored hash is random bytes that
  // nothing hashes to — so it fails exactly as a wrong code does.
  if (!resetSecretsMatch(challenge.code_hash, offered) || !challenge.user_id) {
    const left = RESET_MAX_ATTEMPTS - (challenge.attempts + 1);
    return {
      status: 'refused',
      error:
        left > 0
          ? `${WRONG_CODE} ${left} ${left === 1 ? 'try' : 'tries'} left.`
          : 'Too many incorrect codes have been tried. Request a new one.',
    };
  }

  return {
    status: 'ok',
    challengeId: challenge.id,
    userId: challenge.user_id,
    schoolId: challenge.school_id,
    expiresAt: challenge.expires_at,
  };
}

/**
 * Prove a code by whatever the person signs in with, rather than by a challenge
 * id the screen is holding (2026-12-02).
 *
 * A code the SCHOOL sent — `sendSetPasswordCode` — reaches somebody who never
 * stood at a screen that asked for it, so they hold no challenge id. What they
 * hold is six digits and one of: the email it reached, their mobile number, or
 * their username (an employee ID, an admission-number login, the number
 * itself). This finds the newest live code for that and hands it to
 * `claimAuthChallenge`, which does all of the actual deciding: the attempt is
 * spent first, atomically, and five wrong guesses end that code exactly as they
 * do on the other screens.
 *
 * Two lookups, in order:
 *  1. By DESTINATION — the address the code went to (or, for a code texted
 *     before 2026-12-18, the number, compared on its last ten digits).
 *  2. By ACCOUNT — the identifier resolved the way sign-in resolves it
 *     (`candidateEmails`), and the newest live code of any account it names.
 *     This is what lets an employee ID or an admission-number username work.
 *
 * Nothing found answers `WRONG_CODE`, the sentence a wrong code gets, so the
 * screen says nothing about whether an account exists.
 */
export async function claimAuthChallengeForIdentifier(
  rawIdentifier: string,
  code: string,
  purpose: ChallengePurpose,
): Promise<ClaimOutcome> {
  const identifier = rawIdentifier.trim();
  if (!identifier) {
    return { status: 'refused', error: 'Enter your username, mobile number or email address.' };
  }

  const parsed = parseIdentifier(identifier);
  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

  const live = () =>
    admin
      .from('password_reset_challenges')
      .select('id, destination')
      .eq('purpose', purpose)
      .is('consumed_at', null)
      .not('user_id', 'is', null)
      .gt('expires_at', nowIso);

  // 1. By where it was sent.
  if (parsed.kind !== 'unknown') {
    const last10 = parsed.value.slice(-10);
    const { data } = await (parsed.kind === 'phone'
      ? live().like('destination', `%${last10}`)
      : live().eq('destination', parsed.value)
    )
      .order('created_at', { ascending: false })
      .limit(5);

    const match = (data ?? []).find((row) =>
      parsed.kind === 'phone' ? row.destination.slice(-10) === last10 : true,
    );
    if (match) return claimAuthChallenge(match.id, code, purpose);
  }

  // 2. By the account the identifier names, as sign-in would find it.
  const emails = (await candidateEmails(identifier)).slice(0, 20);
  if (emails.length === 0) return { status: 'refused', error: WRONG_CODE };

  const { data: profiles } = await admin.from('profiles').select('id').in('email', emails);
  const userIds = (profiles ?? []).map((row) => row.id);
  if (userIds.length === 0) return { status: 'refused', error: WRONG_CODE };

  const { data: byAccount } = await live()
    .in('user_id', userIds)
    .order('created_at', { ascending: false })
    .limit(1);

  const found = byAccount?.[0];
  if (!found) return { status: 'refused', error: WRONG_CODE };

  return claimAuthChallenge(found.id, code, purpose);
}

/**
 * The school's OTP, typed into the PASSWORD field of the app's sign-in form by
 * a login that has no password yet (2026-12-05).
 *
 * Found the way `claimAuthChallengeForIdentifier` finds a code — by where it
 * was sent, then by the login the identifier names, so a username, a mobile
 * number and an email all work — but only among logins still waiting for their
 * first password (`passwordHold` is 'first'). Any other login is passed over
 * before a guess is spent, which keeps an ordinary reset code from ever working
 * as a password.
 *
 * Null when there is nothing to try: the caller then answers exactly as it
 * answers a wrong password, so this says nothing about whether a code exists.
 */
export async function claimFirstPasswordCode(
  rawIdentifier: string,
  code: string,
): Promise<ClaimOutcome | null> {
  const identifier = rawIdentifier.trim();
  if (!identifier || !/^\d{6}$/.test(code)) return null;

  const parsed = parseIdentifier(identifier);
  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

  const live = () =>
    admin
      .from('password_reset_challenges')
      .select('id, user_id, channel, destination')
      .eq('purpose', 'password_reset')
      .is('consumed_at', null)
      .not('user_id', 'is', null)
      .gt('expires_at', nowIso);

  type Row = { id: string; user_id: string | null; channel: string; destination: string };
  let rows: Row[] = [];

  // 1. By where it was sent.
  if (parsed.kind !== 'unknown') {
    const last10 = parsed.value.slice(-10);
    const { data } = await (parsed.kind === 'phone'
      ? live().like('destination', `%${last10}`)
      : live().eq('destination', parsed.value)
    )
      .order('created_at', { ascending: false })
      .limit(5);
    rows = (data ?? []).filter((row) => codeWentTo(row, parsed));
  }

  // 2. By the login the identifier names — an employee ID or other username.
  if (rows.length === 0) {
    const emails = (await candidateEmails(identifier)).slice(0, 20);
    if (emails.length > 0) {
      const { data: profiles } = await admin.from('profiles').select('id').in('email', emails);
      const userIds = (profiles ?? []).map((row) => row.id);
      if (userIds.length > 0) {
        const { data } = await live()
          .in('user_id', userIds)
          .order('created_at', { ascending: false })
          .limit(5);
        rows = data ?? [];
      }
    }
  }

  for (const row of rows) {
    if (row.user_id && (await passwordHold(row.user_id)) === 'first') {
      return claimAuthChallenge(row.id, code, 'password_reset');
    }
  }

  return null;
}

/**
 * Mark a proved challenge spent, once, under a race.
 *
 * `is('consumed_at', null)` is what makes it single-use: two submissions of the
 * same form, or a replayed challenge id, match the row once between them and
 * the loser is refused.
 */
export async function consumeAuthChallenge(
  challengeId: string,
  purpose: ChallengePurpose,
): Promise<boolean> {
  const admin = createAdminClient();

  const { data } = await admin
    .from('password_reset_challenges')
    .update({ consumed_at: new Date().toISOString() })
    .eq('id', challengeId)
    // Scoped like every other read of this table (0493). Both callers have
    // already resolved the row under a purpose, so this changes nothing today
    // — it is here so that a third caller cannot spend a challenge of the
    // wrong kind, which is the one way the two codes could become
    // interchangeable after all the deliberate work to keep them apart.
    .eq('purpose', purpose)
    .is('consumed_at', null)
    .select('id');

  return Boolean(data && data.length > 0);
}
