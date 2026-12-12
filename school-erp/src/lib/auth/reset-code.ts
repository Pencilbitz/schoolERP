import { createHash, hkdfSync, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * The arithmetic and the cryptography behind a password-reset code.
 *
 * Split out of `features/auth/password-reset-actions` for the same reason
 * `./account-seal` is split out of the vault: everything in there imports
 * `server-only` and `next/headers` and is therefore unreachable from a test
 * script, while everything that actually needs PROVING — that a code is
 * uniform, that a wrong code never compares equal, that a stored hash cannot be
 * turned back into the code that made it — is pure and lives here.
 *
 * Nothing in this file talks to the database or decides whether a reset may go
 * ahead. It mints secrets, hashes them, and compares hashes.
 */

/* -------------------------------------------------------------------------- */
/* The numbers, and why each is what it is                                    */
/* -------------------------------------------------------------------------- */

/**
 * Sixty minutes — because the approved SMS says so.
 *
 * This was ten, on the reasoning that a code read off a lock screen at lunch
 * should be useless by the afternoon. It is sixty since 2026-12-02 because the
 * DLT templates approved on the platform's header carry "This OTP is valid for
 * 60 minutes" as FIXED text (see `STAFF_OTP_SMS_DLT_TEMPLATE`), and Spring Edge
 * refuses a body that differs from its template. The choice was a code that
 * lasts as long as the message says, or a message that lies about it.
 *
 * What does not widen: the five-guess ceiling is per code, not per minute, and
 * the three-codes-per-quarter-hour limit is unchanged, so a guesser gets no more
 * tries. What does: a code that leaks stays usable for an hour. To go back to
 * ten, register templates with the minutes as a `{#var#}` first.
 */
export const RESET_CODE_TTL_MINUTES = 60;

/**
 * Five guesses at a six-digit code.
 *
 * A million possibilities and five tries is one chance in two hundred thousand
 * per challenge, and the rate limit below bounds how many challenges an
 * attacker may stack up. Raising this is the single easiest way to make the
 * whole flow weak, so it is a constant with a note rather than a setting.
 */
export const RESET_MAX_ATTEMPTS = 5;

/**
 * Three codes to one destination per quarter of an hour.
 *
 * Two different harms, one limit. An SMS costs the school money and a gateway
 * has a per-second ceiling it starts refusing at; and a stranger who knows
 * somebody's mobile number could otherwise use this screen to make that phone
 * buzz all afternoon. Three covers "it did not arrive, send it again" twice,
 * which is as far as anybody should get before the number is the problem rather
 * than the code.
 */
export const RESET_MAX_REQUESTS_PER_WINDOW = 3;
export const RESET_REQUEST_WINDOW_MINUTES = 15;

/* -------------------------------------------------------------------------- */
/* Minting                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Six digits, uniformly distributed, including the ones with leading zeroes.
 *
 * `randomInt` is rejection-sampled by Node, so there is no modulo bias — the
 * obvious `Math.floor(Math.random() * 1e6)` is both biased and predictable, and
 * a predictable reset code is the whole account. The pad matters as much: a
 * generator that skipped 000000-099999 would quietly cost the code a tenth of
 * its range and be invisible to every test that only checks the length.
 */
export function mintResetCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/**
 * The right to set a new password, once, on one challenge.
 *
 * 32 bytes rather than six digits because nothing has to type it — it makes one
 * round trip from the server into a hidden field and back — so it may as well
 * be unguessable rather than merely hard.
 */
export function mintTicket(): string {
  return randomBytes(32).toString('hex');
}

/* -------------------------------------------------------------------------- */
/* Hashing                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The pepper, derived rather than configured.
 *
 * `AUTH_VAULT_SECRET` if it is set, otherwise the service-role key, which the
 * app already cannot run without — so recovery needs no new deployment step.
 * HKDF with a distinct label gives a value cryptographically independent both
 * of the secret it came from AND of the vault key derived from that same
 * secret, so holding one reveals nothing about the other.
 *
 * -- Why a pepper at all, when the hash is already salted by the row id ------
 * The id is IN the table. Six digits is a keyspace of a million, which a laptop
 * exhausts in well under a second, so a copy of this table WITHOUT a pepper is
 * a list of live codes — and the likeliest way for a copy to exist is a backup,
 * which does not carry the application's environment with it.
 *
 * Rotating the secret invalidates every outstanding challenge. That is handled
 * rather than guarded against: the hashes stop comparing equal, everybody in
 * flight asks for a new code, and nothing throws its way onto a screen.
 */
function pepper(): Buffer {
  const secret = process.env.AUTH_VAULT_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) {
    // Never in a deployed app: `serverEnv()` refuses to start without the
    // service-role key. Throwing beats hashing against an empty string, which
    // would work perfectly and be worth nothing.
    throw new Error('A password-reset pepper needs AUTH_VAULT_SECRET or SUPABASE_SERVICE_ROLE_KEY');
  }
  return Buffer.from(hkdfSync('sha256', secret, 'school-erp-password-reset', 'v1', 32));
}

/**
 * Hash a code or a ticket for storage.
 *
 * Bound to the challenge id, so the same code minted for two people hashes to
 * two different values and no row can be replayed against another row.
 *
 * -- Why SHA-256 and not bcrypt ---------------------------------------------
 * A deliberate departure from the rule for passwords, and it holds only because
 * of WHAT is being hashed. Slow hashing exists to make guessing a low-entropy,
 * long-lived, human-chosen secret expensive. These secrets are neither chosen
 * nor durable: a six-digit code dies in ten minutes and after five wrong
 * guesses, and the guessing is bounded by the database rather than by the cost
 * of the hash. The pepper is what carries the weight here, and a peppered
 * SHA-256 is not brute-forceable without it.
 */
export function hashResetSecret(challengeId: string, secret: string): string {
  return createHash('sha256')
    .update(challengeId)
    .update(' ')
    .update(secret)
    .update(pepper())
    .digest('hex');
}

/**
 * A hash that no secret will ever match.
 *
 * What a VOID challenge is given — the row minted for an identifier matching no
 * account, so the screens are identical whether or not somebody is there.
 * Random rather than a fixed sentinel: a constant would make void rows
 * identifiable at a glance in the table.
 */
export function unmatchableHash(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Constant-time comparison of two stored hashes.
 *
 * `===` on a hex string leaks where the first difference is, and a six-digit
 * keyspace is small enough that a timing oracle is a real way in rather than a
 * theoretical one.
 *
 * The length guard is required rather than defensive: `timingSafeEqual` THROWS
 * on a length mismatch instead of returning false, so a truncated or absent
 * stored hash would surface as a 500 where a refusal was meant.
 */
export function resetSecretsMatch(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;

  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  if (left.length === 0 || left.length !== right.length) return false;

  return timingSafeEqual(left, right);
}

/** When a challenge minted now stops being usable. */
export function resetExpiryFrom(now: Date): Date {
  return new Date(now.getTime() + RESET_CODE_TTL_MINUTES * 60_000);
}

/**
 * Five minutes to CHOOSE the password, counted from the moment the code was
 * proved.
 *
 * ── The defect this exists for ────────────────────────────────────────────
 * `verifyPasswordResetCode` used to write `ticket_hash` and `verified_at` and
 * leave `expires_at` alone, so the ticket inherited whatever was left of the
 * code's ten minutes. Somebody who found the SMS nine minutes and fifty
 * seconds after asking for it proved the code, typed a new password twice —
 * and was told the reset was no longer valid, with nothing to say that the
 * clock had been the problem. They then start again, and the three-codes-per-
 * fifteen-minutes limit is already two deep.
 *
 * ── Why it never shortens ─────────────────────────────────────────────────
 * The caller passes the challenge's CURRENT expiry and gets back the later of
 * the two. A code proved in its first minute keeps the eight or nine minutes
 * it still had; only the one proved near the end of its life is topped up. So
 * this can lengthen a window and can never cut one short, which is the only
 * direction that is safe to apply without re-reading why each number is what
 * it is.
 *
 * ── What it does and does not widen ──────────────────────────────────────
 * The row's `expires_at` is also what `claimAuthChallenge` reads, so the CODE
 * lives for the same extended moment. That costs nothing: the top-up happens
 * only once the code has already been proved by whoever is holding it, the
 * attempt ceiling has already been paid down, and the extension is five
 * bounded minutes rather than a fresh ten.
 */
export const RESET_TICKET_TTL_MINUTES = 5;

/**
 * When a reset proved at `now` must have had its password chosen by, given the
 * challenge's existing expiry. Never earlier than `currentExpiry`.
 */
export function resetTicketExpiryFrom(now: Date, currentExpiry: Date): Date {
  const topUp = now.getTime() + RESET_TICKET_TTL_MINUTES * 60_000;
  return new Date(Math.max(topUp, currentExpiry.getTime()));
}

/** The start of the window the rate limit counts requests in. */
export function resetWindowStart(now: Date): Date {
  return new Date(now.getTime() - RESET_REQUEST_WINDOW_MINUTES * 60_000);
}
