import 'server-only';

import { createHash, randomBytes } from 'node:crypto';

/**
 * The secret in a face kiosk's link (0646 §6).
 *
 * 24 random bytes, URL-safe — 32 characters, 192 bits. Only its SHA-256 is
 * stored on `face_kiosks`, so a read of that table (the office can read it)
 * never yields a working link. The key itself is kept in `face_kiosk_keys`,
 * which no client can read, so "Copy link" can hand it back later through
 * `face_kiosk_link_key` to somebody holding `attendance:edit`.
 */
export function newKioskToken(): { token: string; hash: string } {
  const token = randomBytes(24).toString('base64url');
  return { token, hash: hashKioskToken(token) };
}

/** Hex SHA-256 of the key — what `remember_face_kiosk_key` checks it against. */
export function hashKioskToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** A shape check, so a mistyped link never costs a database call. */
export function looksLikeKioskToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{32}$/.test(token);
}

/**
 * Which build of the website this is. The kiosk page is given the one it was
 * made by, and the route reports the one answering now: when the two differ, a
 * screen that has been open for days is running old code and reloads itself
 * when nobody is in front of it.
 */
export function kioskBuild(): string {
  return process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? 'local';
}
