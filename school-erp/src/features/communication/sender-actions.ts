'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { SES_API_PROVIDER } from '@/lib/messaging/ses-provider';
import { createSesIdentity, getSesIdentity, type SesCredentials } from '@/lib/messaging/ses';
import { fail, failed, ok, type ActionResult } from '@/lib/actions/result';
import { isAdminRole } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import type { Json } from '@/types/database';

/**
 * A school claiming the address it sends from.
 *
 * ── Why this exists beside the platform console's version ─────────────────
 * `features/platform/integrations/ses-actions.ts` does the same work for a
 * super admin, and every policy on `mail_identities` was `is_super_admin()`
 * until 0528 — so the whole of §8/§9 went through one operator and the table
 * had one row in it. This is the school-facing half.
 *
 * It is a separate module rather than a flag on that one because the two differ
 * in every dimension that matters: who may call it, which school the row
 * belongs to, whether the school id may be chosen, and which client does the
 * writing. A shared function with four branches would be the place those
 * differences quietly collapse into one.
 *
 * ── Why some writes use the service role ──────────────────────────────────
 * `mail_identities_guard` (0528) refuses to let anybody but the code that
 * asked SES write `verified`, `dkim_status`, `dkim_tokens` or
 * `last_checked_at` — the whole point, since `verified` is what the sender
 * resolution trusts. So the row is written with the admin client, which the
 * trigger recognises.
 *
 * That bypasses RLS, and therefore every query below states its school
 * EXPLICITLY, from the session and never from an argument. An id arriving from
 * a form is checked against that school before anything is written, so a
 * forged id names a row in another tenant and matches nothing.
 *
 * ── Why the AWS credentials are read with the service role too ────────────
 * They are the PLATFORM's, and `platform_integrations` is super-admin-only by
 * policy. A school admin must be able to verify a sender without ever being
 * able to see the key that does it, so the credential is read server-side and
 * never leaves this module — §33.
 */

const EMAIL = z
  .string()
  .trim()
  .toLowerCase()
  .email('That is not an email address.')
  .max(254);

export interface SchoolSenderView {
  id: string;
  identity: string;
  verified: boolean;
  dkimStatus: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  /** A platform-wide identity this school may send on, but not manage. */
  shared: boolean;
}

/** The platform's SES credentials. Never returned to a caller. */
async function platformSes(): Promise<{ credentials: SesCredentials | null; error: string | null }> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('platform_integrations')
    .select('provider, config, secrets')
    .eq('kind', 'smtp')
    .maybeSingle();

  if (!data) return { credentials: null, error: 'Email is not set up for this platform yet.' };
  if (data.provider !== SES_API_PROVIDER) {
    return {
      credentials: null,
      error: 'Sender verification is an Amazon SES feature, and this platform sends another way.',
    };
  }

  const config = (data.config ?? {}) as Record<string, Json | undefined>;
  const secrets = (data.secrets ?? {}) as Record<string, Json | undefined>;
  const str = (bag: Record<string, Json | undefined>, key: string) =>
    typeof bag[key] === 'string' && (bag[key] as string).trim() !== ''
      ? (bag[key] as string).trim()
      : null;

  const region = str(config, 'region');
  const accessKeyId = str(config, 'access_key_id');
  const secretAccessKey = str(secrets, 'secret_access_key');
  if (!region || !accessKeyId || !secretAccessKey) {
    return { credentials: null, error: 'Email is not fully set up for this platform yet.' };
  }

  return { credentials: { region, accessKeyId, secretAccessKey }, error: null };
}

/** Only a school admin manages who the school sends as. */
async function requireSenderAdmin() {
  const session = await requirePage('communication');
  if (!isAdminRole(session.role)) {
    return { session: null, denied: fail('Only an administrator can manage sending addresses.') };
  }
  return { session, denied: null };
}

function view(row: {
  id: string;
  identity: string;
  verified: boolean;
  dkim_status: string | null;
  last_checked_at: string | null;
  last_error: string | null;
  school_id: string | null;
}): SchoolSenderView {
  return {
    id: row.id,
    identity: row.identity,
    verified: row.verified,
    dkimStatus: row.dkim_status,
    lastCheckedAt: row.last_checked_at,
    lastError: row.last_error,
    shared: row.school_id === null,
  };
}

/**
 * Every address this school may send as.
 *
 * Read with the CALLER's client on purpose: the 0528 read policy already scopes
 * it to this school plus the platform-wide identities, which is exactly the set
 * `send.ts` resolves against. The screen therefore shows what the sender will
 * actually consider, rather than a second opinion assembled here.
 */
export async function listSchoolSenders(): Promise<ActionResult<SchoolSenderView[]>> {
  try {
    await requirePage('communication');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('mail_identities')
      .select('id, identity, verified, dkim_status, last_checked_at, last_error, school_id')
      .order('school_id', { nullsFirst: false })
      .order('identity');

    if (error) return failed(error, { action: 'listSchoolSenders' });
    return ok((data ?? []).map(view));
  } catch (error) {
    return failed(error, { action: 'listSchoolSenders' });
  }
}

/**
 * Claim an address, and ask SES to send its verification email.
 *
 * The address is NOT usable when this returns. SES mails the owner and the
 * identity stays unverified until somebody opens that mail — which is the
 * whole flow in §8, and the reason the row records `verified` from SES rather
 * than from the fact that we asked.
 */
export async function claimSchoolSender(input: unknown): Promise<ActionResult<SchoolSenderView>> {
  const parsed = EMAIL.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'That is not an email address.');

  try {
    const { session, denied } = await requireSenderAdmin();
    if (!session) return denied;

    const identity = parsed.data;
    const admin = createAdminClient();

    /*
     * Taken before SES is called, and scoped to this school.
     *
     * Two schools may not both claim one address: SES verifies an identity
     * once per account, so the second school would inherit the first's
     * verification and be able to send as them. The unique index on
     * `lower(btrim(identity))` (0412) is what actually prevents it; this read
     * turns the 23505 into a sentence for the person who typed it.
     */
    const { data: existing } = await admin
      .from('mail_identities')
      .select('id, school_id')
      .eq('identity', identity)
      .maybeSingle();

    if (existing && existing.school_id !== session.schoolId) {
      return fail('That address is already registered to another school.');
    }

    const { credentials, error: credentialError } = await platformSes();
    if (!credentials) return fail(credentialError ?? 'Email is not set up for this platform yet.');

    const result = await createSesIdentity(credentials, identity);
    if (!result.ok || !result.identity) {
      return fail(result.error ?? 'Amazon SES would not accept that address.');
    }

    const row = {
      school_id: session.schoolId,
      identity,
      identity_type: 'email' as const,
      verified: result.identity.verified,
      dkim_status: result.identity.dkimStatus,
      dkim_tokens: result.identity.dkimTokens,
      last_checked_at: new Date().toISOString(),
      last_error: null,
    };

    const { data, error } = existing
      ? await admin
          .from('mail_identities')
          .update(row)
          .eq('id', existing.id)
          .eq('school_id', session.schoolId)
          .select('id, identity, verified, dkim_status, last_checked_at, last_error, school_id')
          .single()
      : await admin
          .from('mail_identities')
          .insert(row)
          .select('id, identity, verified, dkim_status, last_checked_at, last_error, school_id')
          .single();

    if (error) return failed(error, { action: 'claimSchoolSender' });

    revalidatePath('/communication/senders');
    return ok(view(data));
  } catch (error) {
    return failed(error, { action: 'claimSchoolSender' });
  }
}

/**
 * Ask SES where this address now stands.
 *
 * The only way `verified` ever becomes true: somebody opened Amazon's mail and
 * this read noticed. Nothing in the product can set it directly — see 0528.
 */
export async function refreshSchoolSender(id: unknown): Promise<ActionResult<SchoolSenderView>> {
  const parsed = z.string().uuid().safeParse(id);
  if (!parsed.success) return fail('Unknown sending address.');

  try {
    const { session, denied } = await requireSenderAdmin();
    if (!session) return denied;

    const admin = createAdminClient();

    // Scoped by school as well as by id. The admin client ignores RLS, so a
    // forged id must find nothing rather than find somebody else's row.
    const { data: row } = await admin
      .from('mail_identities')
      .select('id, identity')
      .eq('id', parsed.data)
      .eq('school_id', session.schoolId)
      .maybeSingle();

    if (!row) return fail('That sending address does not belong to this school.');

    const { credentials, error: credentialError } = await platformSes();
    if (!credentials) return fail(credentialError ?? 'Email is not set up for this platform yet.');

    const result = await getSesIdentity(credentials, row.identity);

    const { data, error } = await admin
      .from('mail_identities')
      .update({
        verified: result.identity?.verified ?? false,
        dkim_status: result.identity?.dkimStatus ?? null,
        dkim_tokens: result.identity?.dkimTokens ?? [],
        last_checked_at: new Date().toISOString(),
        last_error: result.ok ? null : result.error,
      })
      .eq('id', row.id)
      .eq('school_id', session.schoolId)
      .select('id, identity, verified, dkim_status, last_checked_at, last_error, school_id')
      .single();

    if (error) return failed(error, { action: 'refreshSchoolSender' });

    revalidatePath('/communication/senders');
    return ok(view(data));
  } catch (error) {
    return failed(error, { action: 'refreshSchoolSender' });
  }
}

/**
 * Stop claiming an address here.
 *
 * Deliberately does NOT delete the identity at Amazon: the same address may be
 * verified for another purpose on that account, and a school tidying its own
 * list should not be able to reach into AWS and revoke something it did not
 * create. The row goes; `send.ts` stops resolving it the moment it does.
 */
export async function forgetSchoolSender(id: unknown): Promise<ActionResult<null>> {
  const parsed = z.string().uuid().safeParse(id);
  if (!parsed.success) return fail('Unknown sending address.');

  try {
    const { session, denied } = await requireSenderAdmin();
    if (!session) return denied;

    const supabase = await createClient();
    // The caller's client, so the 0528 write policy is the thing enforcing it —
    // a platform-wide row is not this school's to remove and will not match.
    const { error } = await supabase
      .from('mail_identities')
      .delete()
      .eq('id', parsed.data)
      .eq('school_id', session.schoolId);

    if (error) return failed(error, { action: 'forgetSchoolSender' });

    revalidatePath('/communication/senders');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'forgetSchoolSender' });
  }
}
