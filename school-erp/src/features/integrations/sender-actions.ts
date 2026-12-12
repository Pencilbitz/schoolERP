'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/server';
import { parseIdentity } from '@/features/integrations/identity';
import { SES_API_PROVIDER } from '@/lib/messaging/ses-provider';
import { createSesIdentity, getSesIdentity, type SesCredentials } from '@/lib/messaging/ses';
import type { Json } from '@/types/database';

/**
 * A school registering the address its own mail goes out from.
 *
 * ── The model this implements ──────────────────────────────────────────────
 * The platform does not send as itself. There is no platform sending domain and
 * no shared "from" address: a school mails its parents from an address that
 * school has verified with Amazon, or it does not mail them yet. Replies go
 * straight to the school because the From address IS the school.
 *
 * So onboarding a school is: type your address, click the link Amazon emails
 * you, send. That is the whole flow, and it is why this screen exists at all —
 * `features/platform/integrations/ses-actions.ts` does the same work but only an
 * operator can reach it, which does not scale past a handful of tenants.
 *
 * ── Why these actions hold the key and the screen does not ─────────────────
 * Verification is an authenticated call to SES with the PLATFORM's access key.
 * A school must never hold that key, and `platform_integrations` is closed to
 * them by RLS — `is_super_admin()` on both read and write. So the key is read
 * here, with the admin client, used, and never returned. The screen receives
 * the identity's status and nothing else.
 *
 * `mail_identities` is closed to schools by the same policy, which is why even
 * the reads below go through the admin client rather than the caller's.
 *
 * ── The rule that makes that safe ──────────────────────────────────────────
 * THE SCHOOL ID COMES FROM THE SESSION. Never from an argument, on any path in
 * this file. The admin client bypasses RLS entirely, so the scoping that policy
 * would have done has to be done here instead — and an action that took a
 * school id would let any school register a sender for another, or read one.
 * This is the `p_school` mistake that has been made repeatedly elsewhere in this
 * codebase; it is not going to be made here.
 */

/* -------------------------------------------------------------------------- */
/* What the screen sees                                                       */
/* -------------------------------------------------------------------------- */

export interface SchoolSenderView {
  /** The identity registered with SES, or null when none has been. */
  identity: string | null;
  kind: 'domain' | 'email' | null;
  verified: boolean;
  /** SES's own word: PENDING, SUCCESS, FAILED, NOT_STARTED. Domains only. */
  dkimStatus: string | null;
  /** The CNAMEs to publish. Domains only, and empty once verified. */
  dkimTokens: string[];
  lastCheckedAt: string | null;
  lastError: string | null;
  /** `schools.email` — the address this school states as its own. */
  profileEmail: string | null;
  /**
   * Does the verified identity actually authorise the address the school
   * sends as?
   *
   * ── Why this is not the same question as `verified` ────────────────────────
   * `resolveMailSender` sends as `schools.email` and will only do so if THAT
   * address is covered by a verified identity. The two are edited on different
   * screens, so they drift: verify `office@school.edu`, later change the School
   * profile to `admin@school.edu`, and sending stops — while this screen still
   * says Verified, because the identity genuinely is.
   *
   * Observed for real on 2026-09-17: a school read "Verified" here and resolved
   * to `via: 'unverified'` in the sender. A screen that says a school can send
   * when it cannot is worse than one that says nothing, so the mismatch is
   * computed here and called out.
   */
  coversProfileEmail: boolean;
  /**
   * Whether the platform's SES account is configured and switched on. False
   * means nothing here can work yet and the screen should say so rather than
   * offering a button that will fail.
   */
  accountReady: boolean;
}

function str(bag: Record<string, Json | undefined> | null, key: string): string | null {
  const value = bag?.[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * The platform's SES credentials, read with the admin client and never
 * returned to a caller.
 */
async function platformCredentials(): Promise<{
  credentials: SesCredentials | null;
  error: string | null;
}> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from('platform_integrations')
    .select('provider, is_enabled, config, secrets')
    .eq('kind', 'smtp')
    .maybeSingle();

  if (!data || !data.is_enabled) {
    return {
      credentials: null,
      error:
        'Email is not switched on for this platform yet. Your platform administrator has to configure it before a school can verify a sender.',
    };
  }
  if (data.provider !== SES_API_PROVIDER) {
    return {
      credentials: null,
      error: `The platform mail account is set to "${data.provider}", not Amazon SES. Sender verification is an SES feature.`,
    };
  }

  const config = (data.config ?? {}) as Record<string, Json | undefined>;
  const secrets = (data.secrets ?? {}) as Record<string, Json | undefined>;

  const region = str(config, 'region');
  const accessKeyId = str(config, 'access_key_id');
  const secretAccessKey = str(secrets, 'secret_access_key');

  if (!region || !accessKeyId || !secretAccessKey) {
    return {
      credentials: null,
      error: 'The platform mail account is missing its region or access key.',
    };
  }

  return {
    credentials: {
      region,
      accessKeyId,
      secretAccessKey,
      configurationSet: str(config, 'configuration_set'),
    },
    error: null,
  };
}

/**
 * This school's row, and nothing else's.
 *
 * `school_id` is matched exactly — a platform row (`school_id is null`) is
 * deliberately NOT returned here. It belongs to the operator console, a school
 * cannot act on it, and showing it would suggest otherwise.
 */
async function currentIdentity(schoolId: string) {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from('mail_identities')
    .select('id, identity, identity_type, verified, dkim_status, dkim_tokens, last_checked_at, last_error')
    .eq('school_id', schoolId)
    .maybeSingle();
  return data;
}

async function view(schoolId: string, profileEmail: string | null): Promise<SchoolSenderView> {
  const [row, { credentials }] = await Promise.all([
    currentIdentity(schoolId),
    platformCredentials(),
  ]);

  /*
    The same comparison `resolveMailSender` makes, deliberately repeated rather
    than imported: that function is `server-only`, reads with the service role
    and memoises for a minute — none of which this screen wants. Keeping them
    in step is the point. If they ever disagree, this screen is the one that
    reports a school as able to send when it is not.
  */
  const own = (profileEmail ?? '').trim().toLowerCase();
  const identity = row?.identity?.trim().toLowerCase() ?? null;
  const ownDomain = own.includes('@') ? own.slice(own.indexOf('@') + 1) : '';
  const coversProfileEmail =
    (row?.verified ?? false) &&
    own !== '' &&
    identity !== null &&
    (identity === own || identity === ownDomain);

  return {
    identity: row?.identity ?? null,
    kind: (row?.identity_type as 'domain' | 'email' | undefined) ?? null,
    verified: row?.verified ?? false,
    dkimStatus: row?.dkim_status ?? null,
    dkimTokens: row?.dkim_tokens ?? [],
    lastCheckedAt: row?.last_checked_at ?? null,
    lastError: row?.last_error ?? null,
    profileEmail,
    coversProfileEmail,
    accountReady: credentials !== null,
  };
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

/** What Settings → Mail sender shows on load. */
export async function loadSchoolSender(): Promise<ActionResult<SchoolSenderView>> {
  try {
    const session = await requirePage('settings');
    return ok(await view(session.school.id, session.school.email ?? null));
  } catch (error) {
    return failed(error, { action: 'loadSchoolSender' });
  }
}

/* -------------------------------------------------------------------------- */
/* Registering                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Ask SES to verify an address or domain for THIS school.
 *
 * SES emails the verification link itself, to the address being registered —
 * which is the point: it proves the school controls the mailbox, and it needs
 * nothing from us but the API call. For a domain it returns DKIM CNAMEs
 * instead, and verification happens when those are published.
 */
export async function registerSchoolSender(raw: string): Promise<ActionResult<SchoolSenderView>> {
  try {
    const session = await requirePage('settings', 'edit');
    const schoolId = session.school.id;

    const parsed = parseIdentity(raw);
    if (!parsed.ok) return fail(parsed.error);

    const { credentials, error: credentialError } = await platformCredentials();
    if (!credentials) return fail(credentialError ?? 'The platform mail account is not ready.');

    /*
      An identity belongs to ONE school. 0412's unique index is on the identity
      alone — deliberately, because an identity exists once in an SES account no
      matter who asked for it — so a school claiming a domain another school has
      already registered would collide at the database with a 23505 that reads
      like a bug. Asked and answered here instead.
    */
    const supabase = createAdminClient();
    const { data: claimed } = await supabase
      .from('mail_identities')
      .select('school_id')
      .eq('identity', parsed.value)
      .maybeSingle();

    if (claimed && claimed.school_id !== schoolId) {
      return fail(
        `${parsed.value} is already registered by another school on this platform. An address can only send for one school.`,
      );
    }

    const result = await createSesIdentity(credentials, parsed.value);
    if (!result.ok || !result.identity) {
      return fail(result.error ?? 'Amazon refused that address.');
    }

    const row = {
      school_id: schoolId,
      identity: parsed.value,
      identity_type: parsed.kind,
      verified: result.identity.verified,
      dkim_status: result.identity.dkimStatus,
      dkim_tokens: result.identity.dkimTokens,
      last_checked_at: new Date().toISOString(),
      last_error: null,
    };

    // Read-then-write, not upsert: the unique index is on the EXPRESSION
    // `lower(btrim(identity))`, which Postgres cannot infer from a column name.
    // See the same note in `ses-actions.ts` — an `on_conflict=identity` here
    // would fail on every call, not just on a collision.
    const existing = await currentIdentity(schoolId);
    const { data, error: writeError } = existing
      ? await supabase
          .from('mail_identities')
          .update(row)
          .eq('id', existing.id)
          .select('*')
          .single()
      : await supabase.from('mail_identities').insert(row).select('*').single();

    if (writeError) return failed(writeError, { action: 'registerSchoolSender' });

    await recordAudit({
      action: 'create',
      entityType: 'mail_identity',
      entityId: data.id,
      entityLabel: parsed.value,
      after: { identity: parsed.value, kind: parsed.kind, verified: data.verified },
      summary: `Mail sender ${parsed.value} registered for verification`,
      schoolId,
    });

    revalidatePath('/settings/mail-sender');
    return ok(await view(schoolId, session.school.email ?? null));
  } catch (error) {
    return failed(error, { action: 'registerSchoolSender' });
  }
}

/* -------------------------------------------------------------------------- */
/* Checking                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Ask SES whether the link has been clicked yet.
 *
 * The school presses this after following the email; there is no callback from
 * Amazon that would let the screen update itself. AWS is the authority and this
 * row is a cache of its answer, which is why `last_checked_at` is shown beside
 * it — a screen displaying a verification status without saying how old it is
 * would be claiming something it cannot know.
 */
export async function refreshSchoolSender(): Promise<ActionResult<SchoolSenderView>> {
  try {
    const session = await requirePage('settings', 'edit');
    const schoolId = session.school.id;

    const existing = await currentIdentity(schoolId);
    if (!existing) return fail('This school has not registered a sending address yet.');

    const { credentials, error: credentialError } = await platformCredentials();
    if (!credentials) return fail(credentialError ?? 'The platform mail account is not ready.');

    const result = await getSesIdentity(credentials, existing.identity);

    const supabase = createAdminClient();
    const { error: writeError } = await supabase
      .from('mail_identities')
      .update(
        result.ok && result.identity
          ? {
              verified: result.identity.verified,
              dkim_status: result.identity.dkimStatus,
              dkim_tokens: result.identity.dkimTokens,
              last_checked_at: new Date().toISOString(),
              last_error: null,
            }
          : {
              // The cached verdict is left alone on a failed read. A network
              // blip must not un-verify a school that is sending happily.
              last_checked_at: new Date().toISOString(),
              last_error: result.error ?? 'Amazon did not answer.',
            },
      )
      .eq('id', existing.id);

    if (writeError) return failed(writeError, { action: 'refreshSchoolSender' });

    revalidatePath('/settings/mail-sender');
    return ok(await view(schoolId, session.school.email ?? null));
  } catch (error) {
    return failed(error, { action: 'refreshSchoolSender' });
  }
}

/* -------------------------------------------------------------------------- */
/* Removing                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Forget the sender here. It stays verified at AWS.
 *
 * Said plainly on the screen too, because it is the consequence rather than the
 * act: removing the row stops this school sending, and does not release the
 * identity at Amazon — an operator has to delete it there if it is to be
 * registered by somebody else.
 */
export async function removeSchoolSender(): Promise<ActionResult<SchoolSenderView>> {
  try {
    const session = await requirePage('settings', 'edit');
    const schoolId = session.school.id;

    const existing = await currentIdentity(schoolId);
    if (!existing) return fail('There is no sending address to remove.');

    const supabase = createAdminClient();
    const { error: deleteError } = await supabase
      .from('mail_identities')
      .delete()
      .eq('id', existing.id)
      // Belt and braces. `existing` was already scoped to this school, and the
      // admin client would honour an id alone — this makes a future edit that
      // loses the scoping fail closed instead of deleting another tenant's row.
      .eq('school_id', schoolId);

    if (deleteError) return failed(deleteError, { action: 'removeSchoolSender' });

    await recordAudit({
      action: 'delete',
      entityType: 'mail_identity',
      entityId: existing.id,
      entityLabel: existing.identity,
      before: { identity: existing.identity, verified: existing.verified },
      summary: `Mail sender ${existing.identity} removed — this school can no longer send email`,
      schoolId,
    });

    revalidatePath('/settings/mail-sender');
    return ok(await view(schoolId, session.school.email ?? null));
  } catch (error) {
    return failed(error, { action: 'removeSchoolSender' });
  }
}
