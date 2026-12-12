import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * The cryptography and the cookie arithmetic behind the account vault — and
 * nothing else.
 *
 * Split out of `./account-vault` so it can be TESTED. The vault itself imports
 * `server-only` and `next/headers`, neither of which loads outside a Next
 * request, so every line in it is unreachable from a script. What actually
 * needs proving — that ten accounts round-trip byte-for-byte, that a tampered
 * cookie is refused rather than half-parsed, that the sealed value still fits
 * the chunks the browser will accept — is all here, and G16 exercises it
 * directly (`scripts/ci/account-switch.ts`).
 *
 * See `./account-vault` for what is stored and why it can be.
 */

/** The stored shape. Single-letter keys: this is a cookie, and bytes are the budget. */
export interface StoredEntry {
  i: string; // user id
  e: string | null; // email
  n: string; // display name
  r: string; // role
  s: string | null; // school id
  c: string | null; // school code
  m: string | null; // school name
  t: string; // refresh token
  u: number; // last used, unix seconds
}

export const VAULT_COOKIE = 'erp-accounts';
/** Well under the 4096-byte per-cookie ceiling, leaving room for name and attributes. */
export const VAULT_CHUNK_SIZE = 3000;
/** Ten accounts never approach this; it also bounds the delete sweep on write. */
export const VAULT_MAX_CHUNKS = 8;

const VERSION = 'v1';
const TAG_BYTES = 16;

/**
 * The encryption key, derived rather than configured.
 *
 * `AUTH_VAULT_SECRET` if it is set, otherwise the service-role key — which is
 * already required for the app to run, so switching accounts needs no new
 * deployment step. HKDF with a fixed salt and label gives a key that is
 * cryptographically independent of the secret it came from, so this cannot
 * become a way to learn anything about the service-role key.
 *
 * Rotating that secret makes every existing vault undecryptable. That is
 * handled rather than guarded against: `openVault()` returns null on any
 * failure and the vault reads as empty, so the worst a rotation costs is that
 * everybody signs in again. It never throws its way onto somebody's screen.
 */
export function deriveVaultKey(secret: string | undefined | null): Buffer | null {
  if (!secret) return null;
  return Buffer.from(hkdfSync('sha256', secret, 'school-erp-account-vault', VERSION, 32));
}

export function sealVault(key: Buffer, entries: StoredEntry[]): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(entries), 'utf8'), cipher.final()]);
  const payload = Buffer.concat([body, cipher.getAuthTag()]);
  return `${VERSION}.${iv.toString('base64url')}.${payload.toString('base64url')}`;
}

/**
 * Unseal, or answer null.
 *
 * Every failure is the same answer — a wrong key after a secret rotation, a
 * truncated cookie, a value somebody edited by hand, JSON that is not a list.
 * None of them is something a user can act on, and all of them mean the same
 * thing to the caller: this browser is holding no saved accounts.
 *
 * GCM is what makes "edited by hand" a failure at all rather than a partial
 * parse: the tag is verified before a single plaintext byte is handed back.
 */
export function openVault(key: Buffer, sealed: string): StoredEntry[] | null {
  try {
    const [version, ivPart, bodyPart] = sealed.split('.');
    if (version !== VERSION || !ivPart || !bodyPart) return null;

    const iv = Buffer.from(ivPart, 'base64url');
    const payload = Buffer.from(bodyPart, 'base64url');
    if (payload.length <= TAG_BYTES) return null;

    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(payload.subarray(payload.length - TAG_BYTES));
    const json = Buffer.concat([
      decipher.update(payload.subarray(0, payload.length - TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');

    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return null;

    return (parsed as StoredEntry[]).filter(
      (entry) => entry && typeof entry.i === 'string' && typeof entry.t === 'string',
    );
  } catch {
    return null;
  }
}

/** Split a sealed value into cookie-sized pieces. Rejoining them is `join('')`. */
export function chunkVault(sealed: string): string[] {
  const chunks: string[] = [];
  for (let at = 0; at < sealed.length; at += VAULT_CHUNK_SIZE) {
    chunks.push(sealed.slice(at, at + VAULT_CHUNK_SIZE));
  }
  return chunks;
}
