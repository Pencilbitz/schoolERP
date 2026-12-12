/**
 * What somebody typed into a "who are you" box, and which kind of thing it is.
 *
 * ── Why this is its own module ─────────────────────────────────────────────
 * The rules used to live privately inside `features/auth/actions.ts`, where
 * only sign-in could reach them. Password RECOVERY has to make exactly the same
 * judgement — is this an address, a number, or an employee id — and a second
 * copy of "what counts as a phone number" is a copy that will drift. The day it
 * does, somebody can sign in with their mobile and cannot recover with it, and
 * the two screens will disagree about why.
 *
 * So there is one rule, here, and both callers read it.
 *
 * ── No `server-only`, on purpose ───────────────────────────────────────────
 * Every function here is pure string work with no secrets in it, which makes it
 * directly testable by a script — the same bargain `lib/auth/account-seal` took
 * and for the same reason. Nothing here decides anything on its own; the caller
 * still does the lookup.
 */

/**
 * Does this look like somebody typing a phone number rather than a username?
 *
 * Deliberately loose about punctuation — people type `+91 90000 00001` and
 * `9000000001` and mean the same thing — but strict about content: at least six
 * digits and NOTHING but digits and phone punctuation, so an employee id like
 * `T-2291` is still treated as the username it is.
 */
export function looksLikePhone(identifier: string): boolean {
  const digits = identifier.replace(/\D/g, '');
  return digits.length >= 6 && /^[+\d\s()-]+$/.test(identifier);
}

/** Compare two numbers by their digits, so formatting never decides identity. */
export function samePhone(a: string | null | undefined, b: string): boolean {
  if (!a) return false;
  return a.replace(/\D/g, '') === b.replace(/\D/g, '');
}

/**
 * A `LIKE` pattern that matches every stored number containing these digits in
 * this order, whatever separators sit between them.
 *
 * A deliberate SUPERSET: `samePhone` still decides. It exists so Postgres can
 * do the narrowing instead of PostgREST handing back its 1,000-row maximum and
 * not mentioning that it truncated — see the long note in `signIn`'s
 * `candidateEmails`, which is where this technique was proved.
 *
 * `digits` must already be digits-only; the caller strips it, and the pattern
 * can therefore carry nothing but digits and `%` into the filter.
 */
export function phoneLikePattern(digits: string): string {
  return `%${digits.split('').join('%')}%`;
}

/**
 * The three synthetic domains, none of which is a mailbox.
 *
 * Bulk activation mints `<username>@<school-code>.staff.local` and its
 * `.student.local` / `.parent.local` siblings so Supabase has something unique
 * to key a user on. They look like addresses everywhere an address is printed,
 * and mail to one goes nowhere at all — so anything about to SEND has to ask.
 */
export function isSyntheticAddress(email: string | null | undefined): boolean {
  return Boolean(email && /\.(staff|student|parent)\.local$/i.test(email));
}

export type IdentifierKind = 'email' | 'phone' | 'unknown';

export interface ParsedIdentifier {
  kind: IdentifierKind;
  /** Lower-cased for an address; digits only for a number; trimmed otherwise. */
  value: string;
}

/**
 * Which of the two things this is.
 *
 * An `@` settles it — an address is the only identifier that can contain one,
 * and a malformed one is better refused as a bad address than silently treated
 * as a username nobody has. Otherwise the phone rule above decides, and what is
 * left is `unknown`: an employee id, a blank, a name. The recovery screen
 * refuses those rather than guessing, because there is nowhere to send a code
 * for an employee id — the school issued it, no carrier knows it.
 */
export function parseIdentifier(raw: string): ParsedIdentifier {
  const trimmed = raw.trim();
  if (trimmed.includes('@')) return { kind: 'email', value: trimmed.toLowerCase() };
  if (looksLikePhone(trimmed)) return { kind: 'phone', value: trimmed.replace(/\D/g, '') };
  return { kind: 'unknown', value: trimmed };
}

/**
 * Whether a code that went out on `channel` to `destination` is the one
 * somebody means when they type `identifier` (2026-12-05).
 *
 * A number is compared on its last ten digits, because the stored one and the
 * typed one disagree about `+91` as often as not; an address on its whole,
 * case-folded. A number never matches a mailed code, nor an address a texted
 * one — "Resend" goes back to where the person said they read it.
 */
export function codeWentTo(
  sent: { channel: string; destination: string },
  identifier: ParsedIdentifier,
): boolean {
  if (identifier.kind === 'phone') {
    const last10 = identifier.value.replace(/\D/g, '').slice(-10);
    return (
      sent.channel === 'sms' &&
      last10.length === 10 &&
      sent.destination.replace(/\D/g, '').slice(-10) === last10
    );
  }
  if (identifier.kind === 'email') {
    return sent.channel === 'email' && sent.destination.toLowerCase() === identifier.value;
  }
  return false;
}

/**
 * `deepakvj1810@gmail.com` → `de••••••••@gmail.com`.
 *
 * Enough for the owner to recognise which of their addresses it went to, and
 * not enough for somebody who guessed a mobile number to learn one. The domain
 * stays whole because that is the half that tells you WHERE to go looking, and
 * it is the half an attacker could most easily guess anyway.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '•••';

  const local = email.slice(0, at);
  const domain = email.slice(at);
  const shown = local.slice(0, Math.min(2, local.length - 1));
  return `${shown}${'•'.repeat(Math.max(3, local.length - shown.length))}${domain}`;
}

/**
 * `919000000001` → `•••••• 0001`.
 *
 * The last four only. A parent recognises their own number from them; somebody
 * working through a range cannot reconstruct one they had not already typed.
 */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) return '•'.repeat(6);
  return `•••••• ${digits.slice(-4)}`;
}
