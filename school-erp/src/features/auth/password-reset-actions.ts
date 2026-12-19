'use server';

import { headers } from 'next/headers';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { recordLogin } from '@/lib/audit';
import { brandingForHost } from '@/features/auth/branding';
import { isSyntheticAddress, maskEmail } from '@/lib/auth/identifier';
import {
  claimAuthChallenge,
  claimAuthChallengeForIdentifier,
  consumeAuthChallenge,
  openAuthChallenge,
  resendAuthCode,
  type ClaimOutcome,
} from '@/lib/auth/auth-challenge';
import {
  RESET_CODE_TTL_MINUTES,
  hashResetSecret,
  mintTicket,
  resetSecretsMatch,
  resetTicketExpiryFrom,
} from '@/lib/auth/reset-code';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import {
  activationVerifySchema,
  passwordResetCompleteSchema,
  passwordResetStartSchema,
  passwordResetVerifySchema,
} from '@/features/auth/schema';

/**
 * Recovering a password with a code (0491), mailed to the address on the
 * person's record (2026-12-18).
 *
 * -- Why this exists beside `requestPasswordReset` -----------------------------
 * The older action emails a Supabase recovery LINK to the login address, and
 * most logins in this system have no mailbox there: bulk activation mints
 * synthetic `.staff.local` / `.student.local` / `.parent.local` addresses purely
 * so the auth server has something unique to key a user on. A parent signs in
 * with their mobile number and a teacher with an employee id, and both of them,
 * on the old screen, were told a link had been sent somewhere it had not.
 *
 * So recovery starts from the same identifier sign-in starts from — a mobile
 * number, an email or a username — and the code goes to the real address on
 * that person's staff, guardian or student record. `requestPasswordReset`
 * survives underneath as the fallback for an account with no school, whose
 * messages no school can send; see `startPasswordReset` below.
 *
 * -- Where the hard parts live -------------------------------------------------
 * Not here. The peppered hash, the attempt ceiling, the rate limit and the void
 * challenge are all in `@/lib/auth/auth-challenge`, shared with the sign-in
 * code on `/login` — see that module's header for why a second copy of them
 * would be the dangerous thing.
 *
 * What is left in this file is what is specific to a password reset: the three
 * steps, and the TICKET that carries the right to set a password across the gap
 * between proving the code and choosing one.
 *
 * A session would be the obvious carrier and is the wrong one: it hands a
 * working login to somebody who has proved a mailbox and not yet proved
 * anything else, and it leaves that login standing if they wander off at the
 * password screen. The ticket opens one door, once. See migration 0491.
 */

export type PasswordResetChannel = 'email' | 'link';

export interface PasswordResetChallenge {
  /**
   * Null only on the `link` fallback, which has no code to verify — Supabase
   * holds that token, not this table.
   */
  challengeId: string | null;
  channel: PasswordResetChannel;
  /** The destination, masked: enough to recognise, not enough to learn. */
  hint: string;
  /** Echoed so the verify screen can say "expires in 10 minutes" truthfully. */
  expiresInMinutes: number;
}

const GONE = 'This reset is no longer valid. Start again from the sign-in screen.';

/*
 * The same refusal, for the one person who is owed a reason.
 *
 * Somebody holding the matching ticket has proved the code; if they are refused
 * it is because they spent too long on the password field, and `GONE` sent them
 * back to the start without a hint that the clock was the problem — where the
 * three-codes-per-fifteen-minutes limit was already two deep. Only a holder of
 * the real ticket ever reads this sentence, so it tells a stranger nothing.
 */
const TIMED_OUT =
  'This reset timed out before the password was saved. ' +
  'Start again from the sign-in screen and set the new password straight away.';

/* -------------------------------------------------------------------------- */
/* Step 1 — name yourself                                                     */
/* -------------------------------------------------------------------------- */

export async function startPasswordReset(
  input: unknown,
): Promise<ActionResult<PasswordResetChallenge>> {
  const parsed = passwordResetStartSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const hostSchool = await brandingForHost();

  const outcome = await openAuthChallenge({
    purpose: 'password_reset',
    rawIdentifier: parsed.data.identifier,
    hostSchoolId: hostSchool?.id ?? null,
  });

  if (outcome.status === 'refused') {
    return fail(outcome.error, outcome.field ? { [outcome.field]: [outcome.error] } : undefined);
  }

  /*
   * No school, so nothing to send from: the old mailed link is the honest
   * fallback.
   *
   * `sendEmail` resolves its credentials, its sender and its suppression list
   * from a school, and writes a `message_log` row that a school owns. A
   * platform operator belongs to none, so there is nothing for it to send on.
   * Supabase's own mailer has no such requirement, and a link is what it can
   * produce — so that path stays, for the handful of accounts that are the
   * reason it stays.
   */
  // Only callers that pass `offerSchools` get this; this one does not.
  if (outcome.status === 'choose-school') {
    return fail('That could not be sent. Please try again.');
  }

  if (outcome.status === 'no-school') {
    const { account } = outcome;

    if (!account.email || isSyntheticAddress(account.email)) {
      return fail(
        'This account is not attached to any school yet, so no code can be sent to it. ' +
          'Ask your administrator.',
      );
    }

    const supabase = await createClient();
    const headerList = await headers();
    const origin =
      headerList.get('origin') ?? `https://${headerList.get('host') ?? 'localhost:3000'}`;

    const { error } = await supabase.auth.resetPasswordForEmail(account.email, {
      redirectTo: `${origin}/reset-password`,
    });

    if (error && !error.message.toLowerCase().includes('not found')) {
      return failed(error, { action: 'startPasswordReset.link' });
    }

    return ok({
      challengeId: null,
      channel: 'link',
      hint: maskEmail(account.email),
      expiresInMinutes: RESET_CODE_TTL_MINUTES,
    });
  }

  return ok({
    challengeId: outcome.challenge.challengeId,
    channel: outcome.challenge.channel,
    hint: outcome.challenge.hint,
    expiresInMinutes: outcome.challenge.expiresInMinutes,
  });
}

/* -------------------------------------------------------------------------- */
/* Step 1b — it did not arrive                                                */
/* -------------------------------------------------------------------------- */

export async function resendPasswordResetCode(challengeId: unknown): Promise<ActionResult<null>> {
  if (typeof challengeId !== 'string' || challengeId.length === 0) return ok(null);

  const outcome = await resendAuthCode(challengeId, 'password_reset');
  return outcome.ok ? ok(null) : fail(outcome.error);
}

/* -------------------------------------------------------------------------- */
/* Step 2 — prove the code                                                    */
/* -------------------------------------------------------------------------- */

export async function verifyPasswordResetCode(
  input: unknown,
): Promise<ActionResult<{ ticket: string; expiresInMinutes: number }>> {
  const parsed = passwordResetVerifySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const claim = await claimAuthChallenge(
    parsed.data.challengeId,
    parsed.data.code,
    'password_reset',
  );

  const issued = await issueTicket(claim);
  return issued.ok ? ok({ ticket: issued.data.ticket, expiresInMinutes: issued.data.expiresInMinutes }) : issued;
}

/* -------------------------------------------------------------------------- */
/* Step 2, from a code the school sent — `/activate`                          */
/* -------------------------------------------------------------------------- */

/**
 * Prove an OTP the school emailed when it created this login (2026-12-02).
 *
 * The person never asked for it, so they hold no challenge id: they hold six
 * digits and their username, mobile number or email. The challenge is found by
 * that — see `claimAuthChallengeForIdentifier` — and from there it is the
 * forgot-password flow:
 * a ticket now, the password on the next screen, `completePasswordReset` to
 * spend it. The challenge id comes back because that next screen needs it.
 */
export async function verifyActivationCode(
  input: unknown,
): Promise<ActionResult<{ challengeId: string; ticket: string; expiresInMinutes: number }>> {
  const parsed = activationVerifySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const claim = await claimAuthChallengeForIdentifier(
    parsed.data.identifier,
    parsed.data.code,
    'password_reset',
  );

  return issueTicket(claim);
}

/**
 * Turn a proved code into the one-use right to set a password.
 *
 * Shared by both ways of proving a code, so the ticket rules cannot drift
 * between the screen that asked for its code and the one the school sent.
 */
async function issueTicket(
  claim: ClaimOutcome,
): Promise<ActionResult<{ challengeId: string; ticket: string; expiresInMinutes: number }>> {
  if (claim.status === 'refused') return fail(claim.error);

  /*
   * The ticket: minted now, stored hashed, and spent by the password write.
   *
   * It is the one thing this flow has that the sign-in flow does not, because a
   * reset takes a second round trip — prove, then choose — and something has to
   * carry the right across it without being a session.
   */
  const ticket = mintTicket();
  const admin = createAdminClient();
  const provedAt = new Date();
  const ticketExpiry = resetTicketExpiryFrom(provedAt, new Date(claim.expiresAt));

  const { error } = await admin
    .from('password_reset_challenges')
    .update({
      ticket_hash: hashResetSecret(claim.challengeId, ticket),
      verified_at: provedAt.toISOString(),
      /*
       * The window to CHOOSE a password, topped up here.
       *
       * This update used to leave `expires_at` alone, so the ticket inherited
       * whatever was left of the code's ten minutes: a code proved at 9:50 had
       * ten seconds to type a password twice, and `completePasswordReset`
       * answered GONE without saying the clock was what refused. Never
       * shortens — see `resetTicketExpiryFrom`.
       */
      expires_at: ticketExpiry.toISOString(),
    })
    .eq('id', claim.challengeId);

  if (error) return failed(error, { action: 'verifyPasswordResetCode' });

  /*
   * How long the password step really has, rounded up to the minute the screen
   * can say out loud. Computed from the row that was just written rather than
   * from `RESET_TICKET_TTL_MINUTES`, because a code proved early keeps the rest
   * of its ten minutes and "5 minutes" would then be an understatement the
   * reader would hurry for no reason.
   */
  const expiresInMinutes = Math.max(
    1,
    Math.ceil((ticketExpiry.getTime() - provedAt.getTime()) / 60_000),
  );

  return ok({ challengeId: claim.challengeId, ticket, expiresInMinutes });
}

/* -------------------------------------------------------------------------- */
/* Step 3 — choose the password                                               */
/* -------------------------------------------------------------------------- */

export async function completePasswordReset(input: unknown): Promise<ActionResult<null>> {
  const parsed = passwordResetCompleteSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const admin = createAdminClient();
  const now = new Date();

  const { data: challenge } = await admin
    .from('password_reset_challenges')
    .select('id, user_id, ticket_hash, verified_at, expires_at, consumed_at')
    .eq('id', parsed.data.challengeId)
    .eq('purpose', 'password_reset')
    .maybeSingle();

  // No row, or a row with nobody behind it, is unanswerable before the clock
  // comes into it at all.
  if (!challenge || !challenge.user_id) return fail(GONE);

  const expired = new Date(challenge.expires_at) <= now;

  /*
   * Whether the ticket in hand is the real, unspent proof for this row — asked
   * SEPARATELY from the clock so that a reset which failed only on time can say
   * so.
   *
   * "This reset is no longer valid" is the right answer to a wrong ticket, a
   * replayed one, or a challenge id that was never proved, and it is deliberately
   * incurious. It was also the answer somebody got for taking too long over the
   * password field, who then started again with no idea that hurrying was the
   * fix. Saying "it timed out" only to a holder of the matching ticket tells a
   * stranger nothing they did not already know.
   */
  const proved =
    !!challenge.verified_at &&
    !challenge.consumed_at &&
    resetSecretsMatch(challenge.ticket_hash, hashResetSecret(challenge.id, parsed.data.ticket));

  if (proved && expired) return fail(TIMED_OUT);

  if (expired || !proved) return fail(GONE);

  /*
   * Spend the ticket first.
   *
   * Spending before the password is written rather than after costs the honest
   * case a restart on the rare occasion the auth server refuses the password (a
   * project with breached-password checks switched on will), and it is the
   * ordering that cannot be turned into two password writes from one proof.
   */
  if (!(await consumeAuthChallenge(challenge.id, 'password_reset'))) return fail(GONE);

  /*
   * Its siblings die with it. Any other reset code still live for this login —
   * the school's OTP, an earlier request — must not be left able to choose
   * another password once this one has chosen one.
   */
  await admin
    .from('password_reset_challenges')
    .update({ expires_at: now.toISOString() })
    .eq('user_id', challenge.user_id)
    .eq('purpose', 'password_reset')
    .is('consumed_at', null)
    .gt('expires_at', now.toISOString());

  const { error } = await admin.auth.admin.updateUserById(challenge.user_id, {
    password: parsed.data.password,
  });

  if (error) {
    // Say what the auth server said — "password is too weak", "password has
    // been found in a data breach" — because every one of those is something
    // the person can act on, and "something went wrong" is not.
    return fail(`${error.message} Start the reset again from the sign-in screen.`);
  }

  /*
   * The audit line, and the one place this reset is visible afterwards.
   *
   * `login_events` is what an administrator reads when somebody says their
   * password stopped working. A reset that left no trace anywhere would make
   * "my password changed and I did not change it" unanswerable.
   */
  const { data: profile } = await admin
    .from('profiles')
    .select('email')
    .eq('id', challenge.user_id)
    .maybeSingle();

  if (profile?.email) {
    await recordLogin({
      email: profile.email,
      status: 'success',
      reason: 'Password reset by code',
    });
  }

  return ok(null);
}
