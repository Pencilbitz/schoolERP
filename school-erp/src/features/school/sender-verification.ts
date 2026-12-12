import 'server-only';

import { createHash } from 'node:crypto';

import { createAdminClient } from '@/lib/supabase/server';

/**
 * Proving that a school can read the address it sends as.
 *
 * ── Why this is a module and not two lines in the route ────────────────────
 * The redemption path runs with the service role and no session — the person
 * clicking the link is a school secretary who is not signed in, opening it on a
 * phone. That makes it the one place in this feature where a mistake is
 * expensive, so the whole of it is here, in one file, rather than spread across
 * a route handler that also has rendering to do.
 *
 * ── What a redeemed token means ────────────────────────────────────────────
 * Somebody could read the mailbox at that address, within the hour the link was
 * live. Nothing more. In particular it does NOT mean the provider will send AS
 * that address: Gmail relays only as the account that authenticated or an alias
 * verified inside that Gmail account. The two are unrelated, and the screen has
 * to say so or the badge overpromises.
 */

export interface VerificationEmail {
  subject: string;
  html: string;
  text: string;
}

/** The message itself. Plain, because it is asking for a click on a link. */
export function verificationEmail(
  schoolName: string,
  address: string,
  link: string,
): VerificationEmail {
  const subject = `Confirm ${address} sends for ${schoolName}`;

  const text = [
    `${schoolName} has set ${address} as the address its email is sent from.`,
    '',
    'Open this link to confirm you can read this mailbox:',
    link,
    '',
    'The link stops working in an hour.',
    '',
    'If you were not expecting this, ignore it — nothing changes unless the link is opened.',
  ].join('\n');

  const html = [
    `<p>${escapeHtml(schoolName)} has set <strong>${escapeHtml(address)}</strong> as the address`,
    ' its email is sent from.</p>',
    `<p><a href="${escapeHtml(link)}">Confirm you can read this mailbox</a></p>`,
    `<p style="color:#666">Or paste this in: ${escapeHtml(link)}</p>`,
    '<p style="color:#666">The link stops working in an hour. If you were not expecting this,',
    ' ignore it — nothing changes unless the link is opened.</p>',
  ].join('');

  return { subject, html, text };
}

export type RedeemOutcome =
  | { ok: true; schoolName: string; address: string }
  | { ok: false; reason: 'unknown' | 'expired' | 'changed' };

/**
 * Redeem a token, or explain why it will not redeem.
 *
 * ── Why the service role ───────────────────────────────────────────────────
 * There is no session. The link is opened by whoever reads the school office
 * mailbox, who is very often not a user of this application at all — and
 * requiring them to sign in first would make the proof "an admin clicked a
 * link", which is what the mailbox check exists to be better than.
 *
 * That makes the TOKEN the entire authorisation, which is why it is 32 random
 * bytes, stored only as a hash, single-use, and dead in an hour.
 *
 * ── Why the reasons are distinguished ──────────────────────────────────────
 * "Expired" and "the address has changed since" are both recoverable by
 * pressing the button again, and a reader who is told which one happened knows
 * that. A single "invalid link" would leave somebody wondering whether they had
 * been phished.
 */
export async function redeemSenderVerification(token: string): Promise<RedeemOutcome> {
  if (!token || token.length < 32) return { ok: false, reason: 'unknown' };

  const hash = createHash('sha256').update(token).digest('hex');
  const admin = createAdminClient();

  const { data } = await admin
    .from('schools')
    .select('id, name, email, email_verify_expires')
    .eq('email_verify_hash', hash)
    .maybeSingle();

  if (!data) return { ok: false, reason: 'unknown' };

  const expires = data.email_verify_expires ? Date.parse(data.email_verify_expires) : 0;
  if (!expires || expires < Date.now()) {
    // Burn it. An expired token that stays redeemable the moment somebody
    // fiddles with a clock is not really expired.
    await admin
      .from('schools')
      .update({ email_verify_hash: null, email_verify_expires: null })
      .eq('id', data.id);
    return { ok: false, reason: 'expired' };
  }

  const address = data.email?.trim() || null;
  if (!address) {
    await admin
      .from('schools')
      .update({ email_verify_hash: null, email_verify_expires: null })
      .eq('id', data.id);
    return { ok: false, reason: 'changed' };
  }

  /**
   * The proof names the address it is a proof OF.
   *
   * `email_verified_for` is what the badge is checked against, so a school that
   * verifies one address and then edits the field cannot keep the tick. The
   * trigger in 0307 clears all of this on an address change as well; this is
   * the same rule written where the value is set, because the two must agree
   * and only one of them is enforced by the database.
   */
  const { error } = await admin
    .from('schools')
    .update({
      email_verified_at: new Date().toISOString(),
      email_verified_for: address,
      email_verify_hash: null,
      email_verify_expires: null,
    })
    .eq('id', data.id);

  if (error) return { ok: false, reason: 'unknown' };

  return { ok: true, schoolName: data.name, address };
}

/** Minimal escaping — these values are an address and a URL we built. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
