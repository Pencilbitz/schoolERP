import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * The cryptography behind `./issued-password`, and nothing else.
 *
 * Split out so it can be TESTED, for the same reason `./account-seal` is split
 * from the vault: `./issued-password` reaches the service-role client, which
 * needs a Next request to load. See that module for what is sealed and why.
 *
 * The key is `ISSUED_PASSWORD_SECRET` if set, otherwise the service-role key,
 * through HKDF with its own label. A rotated secret makes `openPassword` answer
 * null; nothing throws.
 */

const VERSION = 'v1';
const TAG_BYTES = 16;

export function passwordKey(): Buffer | null {
  const secret = process.env.ISSUED_PASSWORD_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return null;
  return Buffer.from(hkdfSync('sha256', secret, 'school-erp-issued-password', VERSION, 32));
}

export function sealPassword(password: string): string | null {
  const k = passwordKey();
  if (!k) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', k, iv);
  const body = Buffer.concat([cipher.update(password, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return `${VERSION}.${iv.toString('base64url')}.${body.toString('base64url')}`;
}

export function openPassword(sealed: string | null): string | null {
  if (!sealed) return null;
  const k = passwordKey();
  if (!k) return null;
  try {
    const [version, ivPart, bodyPart] = sealed.split('.');
    if (version !== VERSION || !ivPart || !bodyPart) return null;
    const payload = Buffer.from(bodyPart, 'base64url');
    if (payload.length <= TAG_BYTES) return null;
    const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(ivPart, 'base64url'));
    decipher.setAuthTag(payload.subarray(payload.length - TAG_BYTES));
    return Buffer.concat([
      decipher.update(payload.subarray(0, payload.length - TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}
