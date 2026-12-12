'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import type { z } from 'zod';

import { describeError, fail, failed, invalid, ok, type ActionResult, refusal } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { retryHeldMedia } from '@/lib/messaging/whatsapp-media';
import {
  bankAccountSchema,
  paymentGatewaySchema,
  paymentLinkedAccountSchema,
} from '@/features/fees/schema';
import { splitProfileFor } from '@/lib/payments/types';
import {
  SECRET_KEYS,
  messageTestSchema,
  paymentSchema,
  smsSchema,
  smtpSchema,
  smtpTestSchema,
  whatsappSchema,
} from '@/features/integrations/schema';
import { sendKaleyraEmail, type ProviderResult } from '@/lib/messaging/kaleyra';
import {
  forgetIntegration, sendSms, sendWhatsapp } from '@/lib/messaging/send';
import { sendSmtpEmail, verifySmtp } from '@/lib/messaging/smtp';
import type {
  IntegrationKind,
  Json,
  PlatformIntegrationRow,
  SchoolIntegrationRow,
} from '@/types/database';

/**
 * A school's delivery credentials, edited by the platform.
 *
 * This module is `features/integrations/actions.ts` moved up a level and given
 * a tenant to act on. The rules it kept are the two that were always load-
 * bearing:
 *
 *  1. Secrets travel in one direction only. Nothing here returns a stored
 *     credential — `readIntegrations()` reports WHICH secrets are set, never
 *     what they are. A leaked API key cannot be un-leaked, and an operator
 *     holding fifty schools' keys is fifty times the reason to mean it.
 *  2. A blank secret field means "keep what is stored". That is what lets
 *     somebody fix a typo in an SMTP host without re-typing a password nobody
 *     has written down.
 *
 * ── What changed in the move ────────────────────────────────────────────────
 * The school is a parameter rather than something read off the session, because
 * the caller has no school of their own. Everything that follows from that:
 *
 *  * Authorization is the console's own `integrations` module gate, instead of
 *    the tenant page grant of the same name — which no longer reaches these
 *    tables at all after 0146. The console module is granted to three operator
 *    roles rather than to everyone who can open a tenant, because "may look at
 *    a school" and "may read its live payment key" are different questions.
 *  * `schoolId` is checked against `schools` before it is used. It arrives from
 *    a URL segment, and an operator IS allowed to write to any school, so
 *    nothing downstream would have questioned a made-up one.
 *  * Every audit call names the school. Operator audit rows land in the tenant's
 *    own book so a school can see that its sender id was changed from outside —
 *    see 0147 for why that needed a migration, and what it silently did before.
 *
 * RLS is the backstop rather than the mechanism: 0146 gives super admins these
 * rows across every school and takes them away from everybody else, so this
 * uses the caller's own client. Nothing here needs the service role, and
 * nothing here should acquire it.
 */

/** What a console screen may safely render. */
export interface IntegrationView {
  kind: IntegrationKind;
  provider: string;
  is_enabled: boolean;
  is_verified: boolean;
  verified_at: string | null;
  last_error: string | null;
  config: Record<string, Json | undefined>;
  /** Names of the credentials that currently hold a value. */
  secretsSet: string[];
}

export interface TenantIntegrations {
  smtp: IntegrationView | null;
  sms: IntegrationView | null;
  payment: IntegrationView | null;
  whatsapp: IntegrationView | null;
  /**
   * Which channels this school would send on WITHOUT a row of its own (0309).
   *
   * A blank SMS panel means two completely different things now — "this school
   * cannot send" and "this school sends on the platform's account" — and the
   * screen has no way to tell them apart from the row alone, because in the
   * second case there is no row. So the answer is computed here, where the
   * fallback is visible, rather than guessed at in the component.
   */
  sharedFallback: { sms: boolean; whatsapp: boolean };
  /**
   * Who this school's messages come from, as the school itself states it.
   *
   * Straight off Settings → School profile. One mail server and one SMS gateway
   * serve every tenant, so the credentials are the platform's and these are the
   * only per-school part of sending — which is why the panels show them and do
   * not ask for them. `lib/messaging/send.ts` reads the same three fields at
   * send time, so a screen and a sent message cannot disagree. None of it is a
   * secret: it is on the school's own prospectus.
   */
  schoolMail: {
    email: string | null;
    name: string;
    smsSenderId: string | null;
    /**
     * True when `smsSenderId` is the company's default header from the shared
     * account rather than one the school stated on its own profile.
     */
    smsSenderIsDefault: boolean;
  };
  /**
   * The facts the operator's sender choice needs (0638).
   *
   * Which header the school is on decides which templates fit it: the common
   * ones registered on the company header, or the school's own. So the choice
   * is shown with the number of templates on each side, and an operator about
   * to move a school onto its own header can see it has none registered yet.
   */
  smsSender: {
    companyHeader: string | null;
    ownHeader: string | null;
    ownAccount: boolean;
    /** Active common templates, offered to every school on the company header. */
    commonTemplates: number;
    /** This school's own SMS templates that are approved with a DLT id. */
    ownTemplates: number;
  };
}

/**
 * The school id, confirmed to be one.
 *
 * Returns the row rather than a boolean so callers get the code as well — the
 * payment webhook address is built from it, and re-reading `schools` for that
 * would be a second round trip for something already in hand.
 */
async function requireTenant(
  schoolId: string,
): Promise<{
  id: string;
  code: string;
  name: string;
  email: string | null;
  sms_sender_id: string | null;
}> {
  await requireModule('integrations', 'edit');

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('schools')
    .select('id, code, name, email, sms_sender_id')
    .eq('id', schoolId)
    .maybeSingle();

  if (error) throw new Error(describeError(error));
  if (!data) throw new Error('That school no longer exists.');
  return data;
}

function toView(row: SchoolIntegrationRow): IntegrationView {
  return {
    kind: row.kind,
    provider: row.provider,
    is_enabled: row.is_enabled,
    is_verified: row.is_verified,
    verified_at: row.verified_at,
    last_error: row.last_error,
    config: row.config,
    secretsSet: Object.entries(row.secrets ?? {})
      .filter(([, value]) => typeof value === 'string' && value.length > 0)
      .map(([key]) => key),
  };
}

/**
 * Every integration for one school, in one round trip.
 *
 * ── Why payment is read from somewhere else ─────────────────────────────────
 * Payment stopped being a row of `school_integrations` in 0130: a school may
 * run several merchant accounts so transport money and tuition money settle
 * into different banks, and the payment path reads `payment_gateways`. Reading
 * the old row here would show the screen values nothing updates any more —
 * blank fields on a school whose gateway works, or worse, pre-0130 values
 * beside a gateway that has since been changed.
 */
export async function readIntegrations(
  schoolId: string,
): Promise<ActionResult<TenantIntegrations>> {
  try {
    const tenant = await requireTenant(schoolId);
    const supabase = await createClient();

    // Counted with the service role: the operator has no tenant, and the
    // template tables are scoped to one. Counts only, nothing else leaves.
    const admin = createAdminClient();

    const [
      { data: rows, error },
      { data: gateway, error: gatewayError },
      { data: sharedRows },
      { count: commonCount },
      { count: ownCount },
    ] = await Promise.all([
      supabase.from('school_integrations').select('*').eq('school_id', schoolId),
      supabase
        .from('payment_gateways')
        .select('provider, mode, config, secrets, is_active')
        .eq('school_id', schoolId)
        .is('archived_at', null)
        .order('sort_order')
        .order('created_at')
        .limit(1)
        .maybeSingle(),
      supabase
        .from('platform_integrations')
        .select('kind, is_enabled, config')
        .in('kind', ['sms', 'whatsapp']),
      admin
        .from('platform_sms_templates')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true),
      admin
        .from('communication_templates')
        .select('id', { count: 'exact', head: true })
        .eq('school_id', schoolId)
        .eq('channel', 'sms')
        .eq('is_active', true)
        .eq('approval_status', 'approved')
        .not('dlt_template_id', 'is', null),
    ]);

    if (error) return failed(error, { action: 'readIntegrations' });
    if (gatewayError) return failed(gatewayError, { action: 'readIntegrations' });

    const byKind = new Map<IntegrationKind, IntegrationView>();
    for (const row of (rows ?? []) as SchoolIntegrationRow[]) {
      byKind.set(row.kind, toView(row));
    }

    // Only a channel the school has NOT taken over is actually falling back —
    // a school row wins whole, including a disabled one. Same rule as
    // `loadIntegration`, and it has to be, or the screen would promise a
    // fallback the send path will not use.
    const sharedLive = new Set(
      (sharedRows ?? []).filter((row) => row.is_enabled).map((row) => row.kind),
    );

    // The header this school's SMS actually goes out under: its own, or — when
    // it is on the shared account — the company default. The same order as
    // `smsSenderId` in `lib/messaging/send.ts`.
    const ownSender = tenant.sms_sender_id?.trim() || null;
    const sharedSmsConfig = (sharedRows ?? []).find((row) => row.kind === 'sms')?.config as
      | Record<string, Json | undefined>
      | undefined;
    const defaultSender =
      !byKind.has('sms') && typeof sharedSmsConfig?.sender_id === 'string'
        ? sharedSmsConfig.sender_id.trim() || null
        : null;

    return ok({
      schoolMail: {
        email: tenant.email?.trim() || null,
        name: tenant.name,
        smsSenderId: ownSender ?? defaultSender,
        smsSenderIsDefault: !ownSender && Boolean(defaultSender),
      },
      smsSender: {
        companyHeader:
          typeof sharedSmsConfig?.sender_id === 'string'
            ? sharedSmsConfig.sender_id.trim() || null
            : null,
        ownHeader: ownSender,
        ownAccount: byKind.has('sms'),
        commonTemplates: commonCount ?? 0,
        ownTemplates: ownCount ?? 0,
      },
      sharedFallback: {
        sms: !byKind.has('sms') && sharedLive.has('sms'),
        whatsapp: !byKind.has('whatsapp') && sharedLive.has('whatsapp'),
      },
      smtp: byKind.get('smtp') ?? null,
      sms: byKind.get('sms') ?? null,
      whatsapp: byKind.get('whatsapp') ?? null,
      payment: gateway
        ? {
            kind: 'payment',
            provider: gateway.provider,
            is_enabled: gateway.is_active,
            // `payment_gateways` carries no verification state. A gateway proves
            // itself by a webhook arriving, and claiming "verified" from a
            // column nothing sets would be worse than saying nothing.
            is_verified: false,
            verified_at: null,
            last_error: null,
            config: (gateway.config ?? {}) as Record<string, Json | undefined>,
            secretsSet: Object.entries((gateway.secrets ?? {}) as Record<string, unknown>)
              .filter(([, value]) => typeof value === 'string' && value.length > 0)
              .map(([key]) => key),
          }
        : null,
    });
  } catch (error) {
    return failed(error, { action: 'readIntegrations' });
  }
}

/** Where a save has to invalidate the operator's own screens. */
function revalidateTenant(schoolId: string): void {
  revalidatePath(`/master/tenants/${schoolId}/integrations`);
  revalidatePath('/master/integrations');
}

/**
 * The shared save path for SMTP, SMS and WhatsApp.
 *
 * Splits the validated values into config and secrets by the kind's secret-key
 * list, drops blank secrets so they fall back to the stored value, and clears
 * the verified flag because any credential change invalidates a past test.
 */
async function saveIntegration<TSchema extends z.ZodType>(
  schoolId: string,
  kind: IntegrationKind,
  schema: TSchema,
  input: unknown,
  label: string,
): Promise<ActionResult<null>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const tenant = await requireTenant(schoolId);
    const supabase = await createClient();

    const values = parsed.data as Record<string, unknown>;
    const secretKeys: readonly string[] = SECRET_KEYS[kind];

    const { provider, is_enabled, ...rest } = values as {
      provider: string;
      is_enabled: boolean;
    } & Record<string, unknown>;

    const config: Record<string, Json | undefined> = {};
    const incomingSecrets: Record<string, Json | undefined> = {};

    for (const [key, value] of Object.entries(rest)) {
      if (secretKeys.includes(key)) {
        // Blank means "unchanged" — omit it so the merge below preserves it.
        if (typeof value === 'string' && value.trim() !== '') {
          incomingSecrets[key] = value.trim();
        }
      } else {
        config[key] = (value ?? null) as Json;
      }
    }

    const { data: existing } = await supabase
      .from('school_integrations')
      .select('*')
      .eq('school_id', schoolId)
      .eq('kind', kind)
      .maybeSingle();

    const secrets = { ...(existing?.secrets ?? {}), ...incomingSecrets };

    // Enabling an integration with no credentials at all would fail silently at
    // send time; catch it here where the operator can see why.
    if (is_enabled && secretKeys.length > 0 && Object.keys(secrets).length === 0) {
      return fail(`Add the ${label} credentials before switching it on.`);
    }

    const { error } = await supabase.from('school_integrations').upsert(
      {
        school_id: schoolId,
        kind,
        provider,
        is_enabled,
        config,
        secrets,
        // Credentials changed, so any previous successful test no longer holds.
        is_verified:
          Object.keys(incomingSecrets).length > 0 ? false : existing?.is_verified ?? false,
        last_error: null,
      },
      { onConflict: 'school_id,kind' },
    );

    if (error) return failed(error, { action: 'saveIntegration' });

    await recordAudit({
      action: existing ? 'update' : 'create',
      entityType: 'school_integration',
      entityId: existing?.id ?? null,
      entityLabel: label,
      // Config only — a diff of the secrets would put them in the audit table,
      // which is exactly where credentials must never end up.
      before: existing
        ? { provider: existing.provider, is_enabled: existing.is_enabled, config: existing.config }
        : null,
      after: { provider, is_enabled, config },
      summary: `${label} ${is_enabled ? 'enabled' : 'disabled'} (${provider})${
        Object.keys(incomingSecrets).length ? ' · credentials updated' : ''
      } · by platform`,
      schoolId: tenant.id,
    });

    /*
     * Forget the cached gateway for this school immediately.
     *
     * `loadIntegration` holds its answer for a minute (OI-25) so a campaign does
     * not ask which gateway to use once per message. Without this line an
     * operator who has just fixed a dead credential watches the next send fail
     * anyway for up to sixty seconds — which reads as the fix not working, and
     * is exactly the read-your-own-writes problem `updateTag` solves for the
     * portal caches.
     */
    forgetIntegration(schoolId, kind);

    revalidateTenant(schoolId);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveIntegration' });
  }
}

export async function saveSmtp(schoolId: string, input: unknown): Promise<ActionResult<null>> {
  return saveIntegration(schoolId, 'smtp', smtpSchema, input, 'Email (SMTP)');
}

/* -------------------------------------------------------------------------- */
/* Proving the mail account works                                             */
/* -------------------------------------------------------------------------- */

/**
 * Try the school's mail account and write down what happened.
 *
 * ── Why a settings screen needs this at all ─────────────────────────────────
 * Everything that sends mail in this application does so as a side effect of
 * something else — approving an admission, collecting a fee, publishing a
 * result. So a wrong password does not surface as "the password is wrong". It
 * surfaces weeks later as four hundred `failed` rows in `message_log` and a
 * school that believes its parents were told about the fee due date. This is
 * the one place the question "does this account send?" can be asked directly,
 * and it is why `is_verified` exists on the row.
 *
 * ── What "verified" is allowed to mean ──────────────────────────────────────
 * Only what was actually proved. A handshake that authenticated proves the
 * host, port and password; it does NOT prove the provider will relay as this
 * school's sender address, which is the failure schools actually hit. So a
 * connection test and a real test message both set `is_verified`, and the
 * summary in the audit trail says which of the two happened — an operator
 * reading "Verified" months later should be able to find out how much that
 * badge was worth.
 *
 * ── Why the failure is stored rather than only returned ─────────────────────
 * `last_error` is rendered at the top of the panel. The operator who runs the
 * test is rarely the person who fixes the DNS, and "535 authentication failed"
 * sitting on the screen is the whole handover.
 */
export async function testSmtp(
  schoolId: string,
  input: unknown,
): Promise<ActionResult<{ verified: boolean; detail: string }>> {
  const parsed = smtpTestSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid(parsed.error);

  const to = parsed.data.to?.trim() || null;

  try {
    const tenant = await requireTenant(schoolId);
    const supabase = await createClient();

    const { data: row, error } = await supabase
      .from('school_integrations')
      .select('id, provider, config, secrets')
      .eq('school_id', schoolId)
      .eq('kind', 'smtp')
      .maybeSingle();

    if (error) return failed(error, { action: 'testSmtp' });
    if (!row) return fail('Save the email settings before testing them.');

    const config = (row.config ?? {}) as Record<string, Json | undefined>;
    const secrets = (row.secrets ?? {}) as Record<string, Json | undefined>;

    // The same fallback the send path uses, so the test proves the address
    // parents will really see rather than one only this screen believes in.
    const fromEmail = str(config, 'from_email') ?? (tenant.email?.trim() || null);
    const fromName = str(config, 'from_name') ?? tenant.name;

    if (!fromEmail) {
      return fail(
        'This school has no email address to send as. Add one on its school profile, or set a sender address above.',
      );
    }

    // Kaleyra is an HTTP API with no connection to open, so there is no
    // equivalent of `verify()`. Refusing plainly beats running a "test" that
    // checks nothing and prints a tick.
    if (row.provider === 'kaleyra') {
      if (!to) {
        return fail('Kaleyra has no connection to test — give an address to send a real test message to.');
      }

      const sid = str(config, 'sid');
      const apiKey = str(secrets, 'api_key');
      if (!sid || !apiKey) return fail('Kaleyra email needs an account SID and an API key.');

      const sent = await sendKaleyraEmail({
        sid,
        apiKey,
        fromEmail,
        fromName,
        to,
        subject: `Test message from ${tenant.name}`,
        html: testHtml(tenant.name, fromEmail),
        text: testText(tenant.name, fromEmail),
      });

      return recordTest(supabase, row.id, tenant, sent, fromEmail, to);
    }

    const host = str(config, 'host');
    const port = Number(config.port ?? 0);
    const password = str(secrets, 'password');

    if (!host || !port || !password) {
      return fail("This school's mail account is missing a server, a port or a password.");
    }

    const credentials = {
      host,
      port,
      secure: config.secure === true,
      username: str(config, 'username'),
      password,
      fromEmail,
      fromName,
    };

    const result = to
      ? await sendSmtpEmail(credentials, {
          to,
          subject: `Test message from ${tenant.name}`,
          html: testHtml(tenant.name, fromEmail),
          text: testText(tenant.name, fromEmail),
        })
      : await verifySmtp(credentials);

    return recordTest(supabase, row.id, tenant, result, fromEmail, to);
  } catch (error) {
    return failed(error, { action: 'secrets' });
  }
}

/** The body of a test message. Says what it proves, and what it does not. */
function testHtml(school: string, from: string): string {
  return [
    `<p>This is a test message from ${school}.</p>`,
    `<p>It was sent as <strong>${from}</strong>. If that is the address you want parents`,
    ` to see — and to reply to — the mail account is set up correctly.</p>`,
  ].join('');
}

function testText(school: string, from: string): string {
  return (
    `This is a test message from ${school}.\n\n` +
    `It was sent as ${from}. If that is the address you want parents to see — and to ` +
    'reply to — the mail account is set up correctly.'
  );
}

/**
 * Stamp the outcome onto the row and tell the operator.
 *
 * `verified_at` is only moved on success. A failed test must not look like a
 * successful one that happened to be old.
 */
async function recordTest(
  supabase: Awaited<ReturnType<typeof createClient>>,
  rowId: string,
  tenant: { id: string; name: string },
  result: ProviderResult,
  fromEmail: string,
  to: string | null,
): Promise<ActionResult<{ verified: boolean; detail: string }>> {
  const now = new Date().toISOString();

  await supabase
    .from('school_integrations')
    .update({
      is_verified: result.ok,
      verified_at: result.ok ? now : null,
      last_error: result.ok ? null : (result.error ?? 'The mail server refused the connection.'),
    })
    .eq('id', rowId);

  await recordAudit({
    action: 'update',
    entityType: 'school_integration',
    entityId: rowId,
    entityLabel: 'Email (SMTP)',
    summary: to
      ? `Email test message to ${to} as ${fromEmail} — ${result.ok ? 'delivered to the server' : 'refused'} · by platform`
      : `Email connection test as ${fromEmail} — ${result.ok ? 'passed' : 'failed'} · by platform`,
    schoolId: tenant.id,
  });

  revalidateTenant(tenant.id);

  if (!result.ok) {
    return fail(result.error ?? 'The mail server refused the connection.');
  }

  return ok({
    verified: true,
    detail: to
      ? `Test message accepted for ${to}, sent as ${fromEmail}.`
      : `The mail account signed in. Mail will go out as ${fromEmail}.`,
  });
}

/** A config or secret value as a trimmed string, or null when it is not one. */
function str(bag: Record<string, Json | undefined>, key: string): string | null {
  const value = bag[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

export async function saveSms(schoolId: string, input: unknown): Promise<ActionResult<null>> {
  return saveIntegration(schoolId, 'sms', smsSchema, input, 'SMS gateway');
}

export async function saveWhatsapp(schoolId: string, input: unknown): Promise<ActionResult<null>> {
  const result = await saveIntegration(schoolId, 'whatsapp', whatsappSchema, input, 'WhatsApp');
  if (result.ok && newMediaToken(input)) after(() => retryHeldMedia(createAdminClient(), schoolId).then(() => undefined));
  return result;
}

/** A Meta token for files was typed in (0700): fetch the files that waited for it. */
function newMediaToken(input: unknown): boolean {
  const token = (input as { meta_media_token?: unknown } | null)?.meta_media_token;
  return typeof token === 'string' && token.trim() !== '';
}

/* -------------------------------------------------------------------------- */
/* The account every school shares (0309)                                     */
/* -------------------------------------------------------------------------- */

/**
 * The platform's own gateway account.
 *
 * ── Why this is a different table and not a school row ────────────────────
 * 0304 and 0305 both said it: the credentials are the platform's, and the only
 * per-school part of a message is who it comes from. Until 0309 there was
 * nowhere to put the platform's half, so one Spring Edge key lived in as many
 * copies as there were tenants — four edits to rotate, and a school
 * provisioned on a Tuesday sending nothing until somebody pasted it a fifth
 * time. `lib/messaging/send.ts` now falls back here, and provisioning a school
 * involves no credential step at all.
 *
 * ── The one rule that keeps it comprehensible ─────────────────────────────
 * A school either has its own account or it uses this one. There is no merge.
 * Half a school's credentials from one row and half from another is a
 * configuration nobody can debug at three in the morning when nothing is
 * arriving, which is precisely when somebody has to.
 */
export interface SharedIntegrations {
  sms: IntegrationView | null;
  whatsapp: IntegrationView | null;
  /**
   * The shared mail account — 0412.
   *
   * Absent until now, and that absence is what this whole session is about:
   * `platform_integrations` has accepted kind `smtp` since 0309 and nothing has
   * ever written one, so every school's mail credentials were a per-tenant COPY
   * of one Gmail app password. Four copies today, five hundred in October, one
   * 500-a-day cap across all of them, and no screen anywhere that could say so.
   */
  email: IntegrationView | null;
  /**
   * How many tenants actually fall back to this, and how many have their own.
   *
   * The number is the point of the screen. "Save" on a shared key is an edit to
   * every school that has no row of its own, and an operator about to make one
   * should be told how many that is before they make it.
   */
  reach: {
    sharing: number;
    ownAccount: number;
    /** Schools still holding their own `smtp` row — i.e. still on the old Gmail. */
    ownMail: number;
    total: number;
  };
}

function toSharedView(row: PlatformIntegrationRow): IntegrationView {
  return {
    // The partner key is a payment credential; the view's vocabulary calls
    // that `payment`, as it does for a school's own gateway.
    kind: row.kind === 'payment_partner' ? 'payment' : row.kind,
    provider: row.provider,
    is_enabled: row.is_enabled,
    is_verified: row.is_verified,
    verified_at: row.verified_at,
    last_error: row.last_error,
    config: row.config,
    secretsSet: Object.entries(row.secrets ?? {})
      .filter(([, value]) => typeof value === 'string' && value.length > 0)
      .map(([key]) => key),
  };
}

export async function readSharedIntegrations(): Promise<ActionResult<SharedIntegrations>> {
  try {
    await requireModule('integrations', 'view');
    const supabase = await createClient();

    const [{ data: rows, error }, { count: total }, { data: owners }] = await Promise.all([
      supabase
        .from('platform_integrations')
        .select('*')
        .in('kind', ['sms', 'whatsapp', 'smtp']),
      supabase.from('schools').select('id', { count: 'exact', head: true }),
      // Distinct schools holding a gateway row of their own, on any channel.
      // Those are the tenants a shared-key edit does NOT reach — and on email
      // that is currently every one of them, which is the number the panel
      // shows on the button that offers to move them.
      supabase
        .from('school_integrations')
        .select('school_id, kind')
        .in('kind', ['sms', 'whatsapp', 'smtp']),
    ]);

    if (error) return failed(error, { action: 'readSharedIntegrations' });

    const byKind = new Map<string, IntegrationView>();
    for (const row of (rows ?? []) as PlatformIntegrationRow[]) {
      byKind.set(row.kind, toSharedView(row));
    }

    const ownAccount = new Set((owners ?? []).map((row) => row.school_id)).size;
    const tenants = total ?? 0;

    // Counted apart from `ownAccount`, which folds all three channels together.
    // The mail panel's question is narrower and sharper: how many schools still
    // hold a copy of the old Gmail credentials, and would therefore not notice
    // if the shared SES account were switched on tomorrow.
    const ownMail = new Set(
      (owners ?? []).filter((row) => row.kind === 'smtp').map((row) => row.school_id),
    ).size;

    return ok({
      sms: byKind.get('sms') ?? null,
      whatsapp: byKind.get('whatsapp') ?? null,
      email: byKind.get('smtp') ?? null,
      reach: {
        total: tenants,
        ownAccount,
        ownMail,
        sharing: Math.max(0, tenants - ownAccount),
      },
    });
  } catch (error) {
    return failed(error, { action: 'readSharedIntegrations' });
  }
}

/**
 * Save the shared account.
 *
 * `saveIntegration`'s logic, minus the tenant. Deliberately a separate function
 * rather than a school id made optional: every line of the per-school version
 * that mentions a school — the tenant check, the audit row that lands in that
 * school's own book, the upsert conflict target — would have had to grow a
 * branch, and a credential writer with two modes is one that can be called in
 * the wrong one.
 */
async function saveShared<TSchema extends z.ZodType>(
  kind: 'sms' | 'whatsapp' | 'smtp',
  schema: TSchema,
  input: unknown,
  label: string,
): Promise<ActionResult<null>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('integrations', 'edit');
    const supabase = await createClient();

    const values = parsed.data as Record<string, unknown>;
    const secretKeys: readonly string[] = SECRET_KEYS[kind];

    const { provider, is_enabled, ...rest } = values as {
      provider: string;
      is_enabled: boolean;
    } & Record<string, unknown>;

    const config: Record<string, Json | undefined> = {};
    const incomingSecrets: Record<string, Json | undefined> = {};

    for (const [key, value] of Object.entries(rest)) {
      if (secretKeys.includes(key)) {
        // Blank means "unchanged", exactly as it does per school.
        if (typeof value === 'string' && value.trim() !== '') {
          incomingSecrets[key] = value.trim();
        }
      } else {
        config[key] = (value ?? null) as Json;
      }
    }

    const { data: existing } = await supabase
      .from('platform_integrations')
      .select('*')
      .eq('kind', kind)
      .maybeSingle();

    const secrets = { ...(existing?.secrets ?? {}), ...incomingSecrets };

    if (is_enabled && Object.keys(secrets).length === 0) {
      return fail(`Add the ${label} credentials before switching it on.`);
    }

    const { error } = await supabase.from('platform_integrations').upsert(
      {
        kind,
        provider,
        is_enabled,
        config,
        secrets,
        is_verified:
          Object.keys(incomingSecrets).length > 0 ? false : existing?.is_verified ?? false,
        last_error: null,
      },
      { onConflict: 'kind' },
    );

    if (error) return failed(error, { action: 'saveShared' });

    await recordAudit({
      action: existing ? 'update' : 'create',
      entityType: 'platform_integration',
      entityId: existing?.id ?? null,
      entityLabel: label,
      // Config only. A diff of the secrets would put the platform's live API
      // key in the audit table, which is the one place it must never reach.
      before: existing
        ? { provider: existing.provider, is_enabled: existing.is_enabled, config: existing.config }
        : null,
      after: { provider, is_enabled, config },
      summary: `Shared ${label} ${is_enabled ? 'enabled' : 'disabled'} (${provider})${
        Object.keys(incomingSecrets).length ? ' · credentials updated' : ''
      }`,
      // No school id: this row belongs to the platform, and filing it in one
      // tenant's book would tell that school it owns a change affecting all.
    });

    revalidatePath('/master/integrations');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveShared' });
  }
}

export async function saveSharedSms(input: unknown): Promise<ActionResult<null>> {
  return saveShared('sms', smsSchema, input, 'SMS gateway');
}

export async function saveSharedWhatsapp(input: unknown): Promise<ActionResult<null>> {
  const result = await saveShared('whatsapp', whatsappSchema, input, 'WhatsApp');
  if (result.ok && newMediaToken(input)) after(() => retryHeldMedia(createAdminClient()).then(() => undefined));
  return result;
}

/**
 * The shared mail account.
 *
 * Same writer as the other two, and that is the point: the shape of a shared
 * credential does not change because the channel does. What the SES provider
 * adds is in the schema — a region, a verified domain and an access key instead
 * of a host and a port — and in `resolveMailSender`, which decides what each
 * school sends AS. Neither belongs here.
 */
export async function saveSharedEmail(input: unknown): Promise<ActionResult<null>> {
  return saveShared('smtp', smtpSchema, input, 'mail account');
}

/**
 * Remove the shared account.
 *
 * Every school without its own row stops sending on this channel the moment
 * this returns — which is why the dialog that calls it names the number.
 */
export async function deleteSharedIntegration(
  kind: 'sms' | 'whatsapp' | 'smtp',
): Promise<ActionResult<null>> {
  try {
    await requireModule('integrations', 'edit');
    const supabase = await createClient();

    const { data: existing } = await supabase
      .from('platform_integrations')
      .select('id')
      .eq('kind', kind)
      .maybeSingle();

    const { error } = await supabase.from('platform_integrations').delete().eq('kind', kind);
    if (error) return failed(error, { action: 'deleteSharedIntegration' });

    await recordAudit({
      action: 'delete',
      entityType: 'platform_integration',
      entityId: existing?.id ?? null,
      entityLabel: kind === 'sms' ? 'SMS gateway' : 'WhatsApp',
      summary: `Shared ${kind === 'sms' ? 'SMS gateway' : 'WhatsApp'} removed — every school without its own account stops sending`,
    });

    revalidatePath('/master/integrations');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteSharedIntegration' });
  }
}

/* -------------------------------------------------------------------------- */
/* Proving the gateways work                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Send one real message through a school's SMS gateway or WhatsApp account.
 *
 * ── Why this goes through `lib/messaging` rather than the adapter ──────────
 * The mail tester calls `sendSmtpEmail` directly, because it has to test a
 * credential the operator has just typed and may not have saved. These two have
 * the opposite problem: what needs proving is the whole path — the row is
 * enabled, the provider has an adapter, the key is there, the school's sender
 * header resolved, the number normalised. Reaching past `sendSms` would test a
 * shorter path than the one every real message takes, and a tick against the
 * wrong path is worse than no tick.
 *
 * The side effect is the point as well: the test lands in `message_log` beside
 * the real traffic, with its own purpose, so "we tested it on Tuesday" is a row
 * rather than a memory.
 *
 * ── What a pass means, and what it does not ────────────────────────────────
 * See `messageTestSchema`. WhatsApp refuses what it will not carry; an Indian
 * SMS gateway accepts unregistered text and the carrier drops it silently. So
 * the summary below says which channel was proved, and the sentence returned to
 * the operator does not overclaim for SMS.
 */
async function testChannel(
  schoolId: string,
  channel: 'sms' | 'whatsapp',
  input: unknown,
): Promise<ActionResult<{ detail: string }>> {
  const parsed = messageTestSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const to = parsed.data.to;

  try {
    const tenant = await requireTenant(schoolId);
    const supabase = await createClient();

    /**
     * Which row this school actually sends on — its own, or the platform's.
     *
     * The same order `loadIntegration` resolves in, and it must stay that way:
     * a tester that proved a different account from the one real messages use
     * would be worse than no tester, because it would print a tick.
     */
    const kind: IntegrationKind = channel;
    const [{ data: own, error }, { data: shared }] = await Promise.all([
      supabase
        .from('school_integrations')
        .select('id, is_enabled')
        .eq('school_id', schoolId)
        .eq('kind', kind)
        .maybeSingle(),
      supabase
        .from('platform_integrations')
        .select('id, is_enabled')
        .eq('kind', kind)
        .maybeSingle(),
    ]);

    if (error) return failed(error, { action: 'testChannel' });

    const row = own ?? shared;
    if (!row) {
      return fail(
        `Nothing to test — this school has no ${
          channel === 'sms' ? 'SMS gateway' : 'WhatsApp account'
        } of its own, and no shared account is configured on Master → Integrations.`,
      );
    }
    // A disabled row returns a SKIP from the send path, not a failure, and a
    // skip rendered as a red toast would read as a broken key. Saying it
    // plainly is the difference between "wrong password" and "switched off".
    if (!row.is_enabled) {
      return fail(
        own
          ? 'This channel is switched off for this school. Turn it on and save, then test again.'
          : 'The shared account is switched off. Turn it on under Master → Integrations.',
      );
    }

    const target = {
      schoolId,
      actorId: null,
      purpose: `integration.test.${channel}`,
      entityType: own ? 'school_integrations' : 'platform_integrations',
      entityId: row.id,
    };

    /**
     * Deliberately unregistered.
     *
     * There is no DLT template for "this is a test", and inventing one would
     * mean sending under a registration whose text does not match — the exact
     * silent drop this tester exists to catch. WhatsApp falls back to the
     * school's configured template, which is itself worth proving: a school
     * whose default template name is wrong finds out here rather than during a
     * campaign to four hundred families.
     */
    const body =
      `Test message from ${tenant.name}. ` +
      'If you are reading this, the gateway is set up correctly.';

    const outcome =
      channel === 'sms'
        ? await sendSms(target, to, body)
        : await sendWhatsapp(target, to, body);

    const passed = outcome.status === 'sent';
    const label = channel === 'sms' ? 'SMS gateway' : 'WhatsApp';

    // Stamped on the row that was actually used. A failure against the shared
    // account is a fact about the shared account, and putting it on the school
    // would send the next operator to fix the wrong thing.
    const stamp = {
      is_verified: passed,
      verified_at: passed ? new Date().toISOString() : null,
      last_error: passed ? null : outcome.detail,
    };

    if (own) {
      await supabase.from('school_integrations').update(stamp).eq('id', row.id);
    } else {
      await supabase.from('platform_integrations').update(stamp).eq('id', row.id);
    }

    await recordAudit({
      action: 'update',
      entityType: own ? 'school_integration' : 'platform_integration',
      entityId: row.id,
      entityLabel: label,
      summary: `${label} test message to ${to} via ${
        own ? "this school's account" : 'the shared account'
      } — ${passed ? 'accepted' : 'refused'} · by platform`,
      schoolId: tenant.id,
    });

    revalidateTenant(tenant.id);
    if (!own) revalidatePath('/master/integrations');

    if (!passed) return fail(outcome.detail);

    return ok({
      detail:
        channel === 'sms'
          ? `The gateway accepted a message for ${to}. It cannot confirm the carrier delivered it — check the handset.`
          : `WhatsApp accepted a message for ${to}.`,
    });
  } catch (caught) {
    return failed(caught, { action: 'testChannel' });
  }
}

export async function testSms(
  schoolId: string,
  input: unknown,
): Promise<ActionResult<{ detail: string }>> {
  return testChannel(schoolId, 'sms', input);
}

export async function testWhatsapp(
  schoolId: string,
  input: unknown,
): Promise<ActionResult<{ detail: string }>> {
  return testChannel(schoolId, 'whatsapp', input);
}

/**
 * The school's primary payment gateway.
 *
 * Edits the lowest `sort_order` live row — the same one `resolveGateway` falls
 * back to. A school running several merchant accounts has the rest managed
 * beside this, on the same screen; this is the one-gateway path, which is what
 * most schools need.
 */
export async function savePayment(schoolId: string, input: unknown): Promise<ActionResult<null>> {
  const parsed = paymentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const tenant = await requireTenant(schoolId);
    const supabase = await createClient();

    const { provider, is_enabled, key_secret, webhook_secret, ...rest } = parsed.data;

    const { data: existing } = await supabase
      .from('payment_gateways')
      .select('id, secrets, name')
      .eq('school_id', schoolId)
      .is('archived_at', null)
      .order('sort_order')
      .order('created_at')
      .limit(1)
      .maybeSingle();

    // Blank means "unchanged", exactly as it does for every other integration —
    // there is no "blank the password" path, because blank already means this.
    const incoming: Record<string, string> = {};
    if (typeof key_secret === 'string' && key_secret.trim() !== '') {
      incoming.key_secret = key_secret.trim();
    }
    if (typeof webhook_secret === 'string' && webhook_secret.trim() !== '') {
      incoming.webhook_secret = webhook_secret.trim();
    }

    const secrets: Record<string, Json | undefined> = {
      ...((existing?.secrets ?? {}) as Record<string, Json | undefined>),
      ...incoming,
    };

    if (is_enabled && Object.keys(secrets).length === 0) {
      return fail('Add the payment gateway credentials before switching it on.');
    }

    const config = {
      key_id: rest.key_id,
      mode: rest.mode,
      display_name: rest.display_name ?? null,
    };

    const { error } = existing
      ? await supabase
          .from('payment_gateways')
          .update({ provider, mode: rest.mode, config, secrets, is_active: is_enabled })
          .eq('id', existing.id)
      : await supabase.from('payment_gateways').insert({
          school_id: schoolId,
          // Named for the provider rather than "Default": the name is what the
          // routing screen shows in a picker, and "Default" beside a second
          // account called "Razorpay — Transport" says nothing useful.
          name: provider.charAt(0).toUpperCase() + provider.slice(1),
          provider,
          mode: rest.mode,
          config,
          secrets,
          is_active: is_enabled,
        });

    if (error) return failed(error, { action: 'savePayment' });

    await recordAudit({
      action: existing ? 'update' : 'create',
      entityType: 'payment_gateway',
      entityId: existing?.id ?? null,
      entityLabel: 'Payment gateway',
      before: null,
      after: { provider, is_enabled, config },
      summary: `Payment gateway ${is_enabled ? 'enabled' : 'disabled'} (${provider})${
        Object.keys(incoming).length ? ' · credentials updated' : ''
      } · by platform`,
      schoolId: tenant.id,
    });

    revalidateTenant(schoolId);
    // The school's own routing screen names this account, so its cached copy is
    // now stale even though nobody in that school touched anything.
    revalidatePath('/fees/payment-routing');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'savePayment' });
  }
}

/**
 * Remove an integration entirely.
 *
 * Deleting is the only way to clear stored credentials — there is no "blank the
 * password" path, because blank means "unchanged" everywhere else.
 */
export async function deleteIntegration(
  schoolId: string,
  kind: IntegrationKind,
): Promise<ActionResult<null>> {
  try {
    const tenant = await requireTenant(schoolId);
    const supabase = await createClient();

    const { data: existing } = await supabase
      .from('school_integrations')
      .select('id, provider')
      .eq('school_id', schoolId)
      .eq('kind', kind)
      .maybeSingle();

    const { error } = await supabase
      .from('school_integrations')
      .delete()
      .eq('school_id', schoolId)
      .eq('kind', kind);

    if (error) return failed(error, { action: 'deleteIntegration' });

    await recordAudit({
      action: 'delete',
      entityType: 'school_integration',
      entityId: existing?.id ?? null,
      entityLabel: kind,
      summary: `${kind} integration removed · by platform`,
      schoolId: tenant.id,
    });

    revalidateTenant(schoolId);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteIntegration' });
  }
}

/* -------------------------------------------------------------------------- */
/* Merchant accounts                                                          */
/*                                                                            */
/* `savePayment` above edits a school's PRIMARY gateway, which is all most     */
/* schools have. These two are the multi-account path: a school settling       */
/* transport money and tuition money into different banks runs one merchant    */
/* account per bank, and Fees → Payment routing (still the school's own        */
/* screen, still under the `fees` grant) points each fee at one of them by     */
/* name. Naming an account and holding its keys are two different jobs; only   */
/* the second one moved here.                                                 */
/* -------------------------------------------------------------------------- */

export async function savePaymentGateway(
  schoolId: string,
  input: unknown,
  id?: string,
): Promise<ActionResult<{ id: string; name: string }>> {
  const parsed = paymentGatewaySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const tenant = await requireTenant(schoolId);
    const supabase = await createClient();

    const { key_secret, webhook_secret, key_id, display_name, connection, account_id, ...rest } =
      parsed.data;

    // Blank means unchanged — a stored secret is never sent to the browser, so
    // the field always renders empty and treating that as "clear it" would wipe
    // the keys of any account whose name somebody tidied.
    const incoming: Record<string, string> = {};
    if (typeof key_secret === 'string' && key_secret.trim() !== '') {
      incoming.key_secret = key_secret.trim();
    }
    if (typeof webhook_secret === 'string' && webhook_secret.trim() !== '') {
      incoming.webhook_secret = webhook_secret.trim();
    }

    /**
     * Scoped by school as well as by id.
     *
     * `id` arrives from the browser and an operator legitimately holds every
     * school's accounts, so `eq('id', id)` alone would let a stale or edited
     * form update a DIFFERENT school's merchant account — with RLS agreeing,
     * because RLS's answer here is "operators may touch all of them".
     */
    const existing = id
      ? await supabase
          .from('payment_gateways')
          .select('secrets')
          .eq('id', id)
          .eq('school_id', schoolId)
          .maybeSingle()
      : null;

    if (id && !existing?.data) return fail('That payment account is not in this school.');

    const secrets = {
      ...((existing?.data?.secrets ?? {}) as Record<string, Json>),
      ...incoming,
    };

    // A partner-connected account carries no key of its own: the platform's
    // partner key reaches it (0721), so there is nothing to require here.
    if (connection === 'own' && rest.is_active && !secrets.key_secret) {
      return fail('Add this account\u2019s credentials before switching it on.');
    }

    const payload = {
      ...rest,
      config:
        connection === 'partner'
          ? {
              connection,
              account_id: account_id ?? null,
              mode: rest.mode,
              display_name: display_name ?? null,
            }
          : { connection, key_id, mode: rest.mode, display_name: display_name ?? null },
      secrets,
    };

    const { data, error } = id
      ? await supabase
          .from('payment_gateways')
          .update(payload)
          .eq('id', id)
          .eq('school_id', schoolId)
          .select('id, name')
          .single()
      : await supabase
          .from('payment_gateways')
          .insert({ ...payload, school_id: schoolId })
          .select('id, name')
          .single();

    if (error) {
      return refusal(error,
        error.code === '23505' ? 'An account with that name already exists.' : describeError(error),
        { action: 'savePaymentGateway' },
      );
    }

    await recordAudit({
      action: id ? 'update' : 'create',
      entityType: 'payment_gateway',
      entityId: data.id,
      entityLabel: data.name,
      // Config only. A diff of the secrets would put credentials in the audit
      // table, which is the one place they must never reach.
      after: {
        name: data.name,
        provider: rest.provider,
        is_active: rest.is_active,
        connection,
        account_id: connection === 'partner' ? (account_id ?? null) : null,
      },
      summary: `Payment account \u201c${data.name}\u201d saved${
        Object.keys(incoming).length ? ' \u00b7 credentials updated' : ''
      } \u00b7 by platform`,
      schoolId: tenant.id,
    });

    revalidateTenant(schoolId);
    revalidatePath('/fees/payment-routing');
    return ok({ id: data.id, name: data.name });
  } catch (error) {
    return failed(error, { action: 'savePaymentGateway' });
  }
}

/** Retire a merchant account. Routes pointing at it stop resolving. */
export async function archivePaymentGateway(
  schoolId: string,
  id: string,
): Promise<ActionResult<null>> {
  try {
    const tenant = await requireTenant(schoolId);
    const operator = await requireModule('integrations', 'edit');
    const supabase = await createClient();

    const { data: existing } = await supabase
      .from('payment_gateways')
      .select('id, name')
      .eq('id', id)
      .eq('school_id', schoolId)
      .maybeSingle();

    if (!existing) return fail('That payment account is not in this school.');

    const { error } = await supabase
      .from('payment_gateways')
      .update({
        archived_at: new Date().toISOString(),
        archived_by: operator.operatorId,
        // Switched off as well as retired. `resolve_payment_route` already
        // skips archived rows, but `resolveGateway`'s fallback reads is_active
        // — and an account nobody can see should not go on being the school's
        // default.
        is_active: false,
      })
      .eq('id', id)
      .eq('school_id', schoolId);

    if (error) return failed(error, { action: 'archivePaymentGateway' });

    await recordAudit({
      action: 'delete',
      entityType: 'payment_gateway',
      entityId: existing.id,
      entityLabel: existing.name,
      summary: `Payment account \u201c${existing.name}\u201d retired \u00b7 by platform`,
      schoolId: tenant.id,
    });

    revalidateTenant(schoolId);
    revalidatePath('/fees/payment-routing');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'archivePaymentGateway' });
  }
}


/**
 * Attach a settlement destination to one of the school's banks — see 0310.
 *
 * ── What this action is actually guarding ──────────────────────────────────
 * Three things the database cannot check for itself, all of which produce money
 * in the wrong place rather than an error:
 *
 *  1. THE GATEWAY AND THE BANK BELONG TO THIS SCHOOL. An operator holds every
 *     tenant's accounts, so a stale form — or a `tenantId` edited in the URL —
 *     could otherwise attach school A's bank to school B's merchant account.
 *     The composite foreign keys in 0310 catch the mismatched PAIR, but they
 *     cannot catch a pair that is internally consistent and belongs to the
 *     wrong tenant entirely, because `school_id` arrives from the same form.
 *     So both parents are re-read and checked against the tenant.
 *
 *  2. THE ID LOOKS LIKE THE PROVIDER'S. A Razorpay linked account id pasted
 *     into a Cashfree vendor field is accepted by this system, accepted at save
 *     time by the gateway, and rejected only when a parent tries to pay. The
 *     check is per provider and deliberately loose — it refuses what cannot
 *     possibly be right, not what merely looks unusual.
 *
 *  3. AN ACTIVE DESTINATION HAS TO BE ACTIVE AT THE GATEWAY TOO. Switching on a
 *     row whose `status` is `pending` arms a path that holds money instead of
 *     settling it. Refused here, with the reason, rather than at the counter.
 */
export async function saveLinkedAccount(
  schoolId: string,
  input: unknown,
  id?: string,
): Promise<ActionResult<{ id: string; name: string }>> {
  const parsed = paymentLinkedAccountSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const tenant = await requireTenant(schoolId);
    const supabase = await createClient();
    const data = parsed.data;

    // Guard 1 — both parents, re-read against THIS tenant.
    const [{ data: gateway }, { data: bankRows }] = await Promise.all([
      supabase
        .from('payment_gateways')
        .select('id, name, provider')
        .eq('id', data.gateway_id)
        .eq('school_id', schoolId)
        .is('archived_at', null)
        .maybeSingle(),
      /*
       * Through the definer function — see 0311, and the note on the page.
       *
       * Reading `bank_accounts` directly here returns nothing for an operator,
       * so this check would have refused EVERY save with "that bank account is
       * not in this school" — a message that is both wrong and unactionable,
       * about the one field the whole feature turns on.
       */
      supabase.rpc('tenant_bank_accounts', { p_school: schoolId }),
    ]);

    if (!gateway) return fail('That merchant account is not in this school.');

    // The tenant check is still a tenant check: the function is scoped to
    // `schoolId`, so a bank id from a stale form simply is not in the result.
    const bank = (bankRows ?? []).find((row) => row.id === data.bank_account_id);
    if (!bank) return fail('That bank account is not in this school.');

    // Guard 2 — does the id look like this provider's?
    const profile = splitProfileFor(gateway.provider);
    if (profile.idPattern && !new RegExp(profile.idPattern).test(data.provider_account_id)) {
      return fail(`${profile.idHint} Read it from ${profile.where}.`);
    }

    // Guard 3 — live here must mean live there.
    if (data.is_active && data.status !== 'active') {
      return fail(
        `This destination is marked “${data.status}” at the gateway. Money sent to an account ` +
          'that is not active is held rather than settled, so it cannot be switched on yet.',
      );
    }

    const payload = {
      gateway_id: data.gateway_id,
      bank_account_id: data.bank_account_id,
      name: data.name,
      provider_account_id: data.provider_account_id,
      status: data.status,
      is_active: data.is_active,
      note: data.note ?? null,
    };

    const { data: saved, error } = id
      ? await supabase
          .from('payment_linked_accounts')
          .update(payload)
          .eq('id', id)
          .eq('school_id', schoolId)
          .select('id, name')
          .single()
      : await supabase
          .from('payment_linked_accounts')
          .insert({ ...payload, school_id: schoolId })
          .select('id, name')
          .single();

    if (error) {
      // 0310 writes three different unique constraints over this table and they
      // fail for three different reasons. A bare "already exists" would send an
      // operator to the wrong one.
      if (error.code === '23505') {
        const detail = `${error.message} ${error.details ?? ''}`;
        if (detail.includes('idx_linked_account_per_bank')) {
          return fail(
            `“${bank.name}” already settles through another destination on this merchant ` +
              'account. One bank has one destination — edit the existing one instead.',
          );
        }
        if (detail.includes('idx_linked_account_per_provider_id')) {
          return fail('That gateway account id is already attached to this merchant account.');
        }
        return fail('A destination with that name already exists.');
      }
      return failed(error, { action: 'bank' });
    }

    await recordAudit({
      action: id ? 'update' : 'create',
      entityType: 'payment_linked_account',
      entityId: saved.id,
      entityLabel: saved.name,
      after: {
        name: saved.name,
        gateway: gateway.name,
        bank: bank.name,
        // The gateway-side id is not a credential — it appears in the school's
        // own settlement report — and it is the single most useful thing to
        // have in the trail when money lands somewhere unexpected.
        provider_account_id: data.provider_account_id,
        status: data.status,
        is_active: data.is_active,
      },
      summary:
        `Settlement destination \u201c${saved.name}\u201d saved \u00b7 ${bank.name} ` +
        `\u2192 ${data.provider_account_id} on ${gateway.name} \u00b7 by platform`,
      schoolId: tenant.id,
    });

    revalidateTenant(schoolId);
    // The banking screen shows which bank settles where, so it is stale now.
    revalidatePath('/fees/banking');
    return ok({ id: saved.id, name: saved.name });
  } catch (error) {
    return failed(error, { action: 'bank' });
  }
}

/**
 * Retire a destination. Payments routed to its bank go back to the merchant.
 *
 * Archived rather than deleted, for the reason every money table in this system
 * is: `fee_payment_orders.linked_account_id` points at it, and an order has to
 * go on being able to say where its money actually went.
 */
export async function archiveLinkedAccount(
  schoolId: string,
  id: string,
): Promise<ActionResult<null>> {
  try {
    const tenant = await requireTenant(schoolId);
    const operator = await requireModule('integrations', 'edit');
    const supabase = await createClient();

    const { data: existing } = await supabase
      .from('payment_linked_accounts')
      .select('id, name')
      .eq('id', id)
      .eq('school_id', schoolId)
      .maybeSingle();

    if (!existing) return fail('That destination is not in this school.');

    const { error } = await supabase
      .from('payment_linked_accounts')
      .update({
        archived_at: new Date().toISOString(),
        archived_by: operator.operatorId,
        // Switched off as well as retired, so nothing goes on resolving through
        // it. Same pairing as archivePaymentGateway, and for the same reason.
        is_active: false,
      })
      .eq('id', id)
      .eq('school_id', schoolId);

    if (error) return failed(error, { action: 'archiveLinkedAccount' });

    await recordAudit({
      action: 'delete',
      entityType: 'payment_linked_account',
      entityId: existing.id,
      entityLabel: existing.name,
      summary: `Settlement destination \u201c${existing.name}\u201d retired \u00b7 by platform`,
      schoolId: tenant.id,
    });

    revalidateTenant(schoolId);
    revalidatePath('/fees/banking');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'archiveLinkedAccount' });
  }
}


/* -------------------------------------------------------------------------- */
/* A tenant's bank accounts, from the console (0313)                          */
/*                                                                            */
/* The school's own screen at /fees/banking is unchanged and is still where a  */
/* bursar does this. These exist because the operator setting up split         */
/* settlement needs the bank to EXIST before a destination can attach to it,   */
/* and on this installation three of four tenants have none at all.           */
/* -------------------------------------------------------------------------- */

export async function saveTenantBankAccount(
  schoolId: string,
  input: unknown,
  id?: string,
): Promise<ActionResult<{ id: string }>> {
  const parsed = bankAccountSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const tenant = await requireTenant(schoolId);
    const supabase = await createClient();
    const values = parsed.data;

    /*
     * Through the definer function, not the table.
     *
     * `bank_accounts` is under `apply_tenant_rls`, so an operator — who has no
     * school_id — cannot read or write it directly. 0311 opened the read; this
     * is the write, and it carries the "one default per school" rule in SQL so
     * the two editing paths cannot disagree about it.
     */
    const { data, error } = await supabase.rpc('tenant_save_bank_account', {
      p_school: schoolId,
      p_id: id ?? null,
      p_name: values.name,
      p_account_number: values.account_number ?? null,
      p_ifsc: values.ifsc ?? null,
      p_branch: values.branch ?? null,
      p_is_default: values.is_default,
      p_is_active: values.is_active,
    });

    if (error) {
      // The function raises sentences meant to be read — "That bank account is
      // not in this school." Passed through rather than flattened, the same way
      // the payment-mode guard's message is.
      return fail(
        error.code === '23505'
          ? `An account called \u201c${values.name}\u201d already exists in this school.`
          : (error.message ?? describeError(error)),
      );
    }

    await recordAudit({
      action: id ? 'update' : 'create',
      entityType: 'bank_account',
      entityId: data as unknown as string,
      entityLabel: values.name,
      after: {
        name: values.name,
        ifsc: values.ifsc ?? null,
        is_default: values.is_default,
        is_active: values.is_active,
      },
      summary: `Bank account \u201c${values.name}\u201d saved \u00b7 by platform`,
      schoolId: tenant.id,
    });

    revalidateTenant(schoolId);
    // The school's own screen shows these, and the mapping screen names them.
    revalidatePath('/fees/banking');
    return ok({ id: data as unknown as string });
  } catch (error) {
    return failed(error, { action: 'saveTenantBankAccount' });
  }
}

/**
 * Retire a tenant's bank account.
 *
 * The interesting failure is the one the function refuses: a bank that a live
 * linked settlement account still pays into. `attachLinkedAccount` joins a
 * destination to a bank without looking at whether the bank is archived — the
 * gateway-side account stays valid whatever this system calls it — so archiving
 * first would leave money flowing into an account every screen describes as
 * retired.
 */
export async function archiveTenantBankAccount(
  schoolId: string,
  id: string,
): Promise<ActionResult<null>> {
  try {
    const tenant = await requireTenant(schoolId);
    const supabase = await createClient();

    const { data: existing } = await supabase.rpc('tenant_bank_accounts', {
      p_school: schoolId,
    });
    const row = (existing ?? []).find((bank) => bank.id === id);
    if (!row) return fail('That bank account is not in this school.');

    const { error } = await supabase.rpc('tenant_archive_bank_account', {
      p_school: schoolId,
      p_id: id,
    });

    if (error) return fail(error.message ?? describeError(error));

    await recordAudit({
      action: 'delete',
      entityType: 'bank_account',
      entityId: id,
      entityLabel: row.name,
      summary: `Bank account \u201c${row.name}\u201d retired \u00b7 by platform`,
      schoolId: tenant.id,
    });

    revalidateTenant(schoolId);
    revalidatePath('/fees/banking');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'row' });
  }
}
