import 'server-only';

import { openPassword, sealPassword } from '@/lib/auth/password-seal';
import { createAdminClient } from '@/lib/supabase/server';
import type { IssuedPasswordSource } from '@/types/database';

/**
 * The password the school issued, kept sealed until its owner changes it (0639).
 *
 * ── Why it is kept at all ──────────────────────────────────────────────────
 * The office asked for it. A password the school chose is one the school
 * already knows; keeping it lets an administrator answer "what was it?" without
 * resetting it again. A password the PERSON chose is never kept: the trigger in
 * 0639 deletes the row the moment the hash changes, so this module can only
 * ever reveal a password nobody has replaced yet.
 *
 * ── The key ────────────────────────────────────────────────────────────────
 * `ISSUED_PASSWORD_SECRET` if set, otherwise the service-role key, which every
 * deployment already has. HKDF with its own label, so this key is independent
 * of the account vault's even though both may derive from the same secret.
 * Rotating the secret makes stored passwords unreadable: `reveal` then answers
 * null and the screen says "reset to see a new one". Nothing throws.
 *
 * ── Before 0639 is applied ─────────────────────────────────────────────────
 * Every read and write here tolerates the table not existing yet: a store is
 * skipped and a read is empty. The credential flows must keep working on a
 * database the migration has not reached.
 */

/** True for "the table is not there yet" — 0639 not applied. */
function missingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    /issued_passwords/.test(error.message ?? '')
  );
}

export interface IssuedPasswordWrite {
  profileId: string;
  schoolId: string;
  /** The plain password, or null for an OTP handover nobody at school sees. */
  password: string | null;
  source: IssuedPasswordSource;
  mustChange: boolean;
  actorId: string;
}

/**
 * Record what was just issued. Call AFTER the auth server accepted the password:
 * the 0639 trigger deletes the row when the hash changes, so writing first would
 * be undone by the update that follows.
 */
export async function storeIssuedPasswords(rows: IssuedPasswordWrite[]): Promise<void> {
  if (rows.length === 0) return;
  const admin = createAdminClient();
  const { error } = await admin.from('issued_passwords').upsert(
    rows.map((row) => ({
      profile_id: row.profileId,
      school_id: row.schoolId,
      sealed: row.password ? sealPassword(row.password) : null,
      source: row.source,
      must_change: row.mustChange,
      issued_by: row.actorId,
      issued_at: new Date().toISOString(),
    })),
    { onConflict: 'profile_id' },
  );
  if (error && !missingTable(error)) {
    console.error('[issued-password] store failed:', error.message);
  }
}

export interface IssuedPasswordState {
  /** A readable password is on file and can be revealed. */
  stored: boolean;
  source: IssuedPasswordSource;
  mustChange: boolean;
  issuedAt: string;
}

/**
 * What the accounts screen shows per login, without the passwords themselves.
 * A login with no entry has a password only its owner knows.
 */
export async function readIssuedPasswordStates(
  schoolId: string,
): Promise<Map<string, IssuedPasswordState>> {
  const out = new Map<string, IssuedPasswordState>();
  const admin = createAdminClient();
  const pageSize = 1000;

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await admin
      .from('issued_passwords')
      .select('profile_id, sealed, source, must_change, issued_at')
      .eq('school_id', schoolId)
      .order('profile_id')
      .range(from, from + pageSize - 1);

    if (error) {
      if (!missingTable(error)) console.error('[issued-password] read failed:', error.message);
      return out;
    }

    for (const row of data ?? []) {
      out.set(row.profile_id, {
        stored: Boolean(row.sealed),
        source: row.source,
        mustChange: row.must_change,
        issuedAt: row.issued_at,
      });
    }

    if ((data ?? []).length < pageSize) return out;
  }
}

/** The readable passwords for these logins, issued by this school. */
export async function revealIssuedPasswords(
  schoolId: string,
  profileIds: string[],
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (profileIds.length === 0) return out;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('issued_passwords')
    .select('profile_id, sealed')
    .eq('school_id', schoolId)
    .in('profile_id', profileIds);

  if (error) {
    if (!missingTable(error)) console.error('[issued-password] reveal failed:', error.message);
    return out;
  }

  for (const row of data ?? []) out.set(row.profile_id, openPassword(row.sealed));
  return out;
}

/**
 * Why this login has to choose a password before it may carry on, if it does.
 *
 * - `first` — the school created the login by OTP (source 'otp') and nobody has
 *   chosen a password for it yet. The auth server holds a random one that no
 *   person has ever seen, so the first sign-in, by the school's OTP, is where
 *   the owner picks theirs (2026-12-05).
 * - `school_set` — the school set the password and ticked "change at next
 *   sign-in".
 *
 * Both rows are deleted by the 0639 trigger the moment the password hash
 * changes, so the hold lifts by itself whichever screen sets the password.
 * A missing table (0639 not applied) is no hold, like every read here.
 */
export type PasswordHold = 'first' | 'school_set';

export async function passwordHold(profileId: string): Promise<PasswordHold | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from('issued_passwords')
    .select('source, must_change')
    .eq('profile_id', profileId)
    .maybeSingle();
  if (error || !data) return null;
  if (data.source === 'otp') return 'first';
  return data.must_change ? 'school_set' : null;
}

/** Whether this login was told to change its password at the next sign-in. */
export async function mustChangePassword(profileId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from('issued_passwords')
    .select('must_change')
    .eq('profile_id', profileId)
    .maybeSingle();
  if (error) return false;
  return Boolean(data?.must_change);
}
