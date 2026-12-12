'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requireModule } from '@/lib/platform/auth';
import { createClient } from '@/lib/supabase/server';
import type { ProviderResult } from '@/lib/messaging/kaleyra';
import { sendKaleyraEmail } from '@/lib/messaging/kaleyra';
import { sendResendEmail } from '@/lib/messaging/resend';
import { RESEND_PROVIDER } from '@/lib/messaging/resend-provider';
import { SES_API_PROVIDER } from '@/lib/messaging/ses-provider';
import {
  createSesIdentity,
  getSesAccount,
  getSesIdentity,
  sendSesEmail,
  type SesAccount,
  type SesCredentials,
} from '@/lib/messaging/ses';
import { readReputation, type Reputation } from '@/features/observability/health';
import type { Json, MailIdentityRow } from '@/types/database';

/**
 * Everything about SES that is not "save a credential" — 0412.
 *
 * ── Why a separate module ──────────────────────────────────────────────────
 * `actions.ts` next door is sixteen hundred lines and edited by more than one
 * person at a time. The shared-credential writer genuinely belongs there,
 * because saving an SES key is the same act as saving a Spring Edge key and
 * should not acquire a second implementation. Verifying a domain is not: it
 * talks to AWS, it writes a different table, and it has a state machine —
 * registered, published, verified — that nothing else in that file has.
 *
 * ── Why the operator does this and not the school ──────────────────────────
 * Verification needs the platform's access key. A school-facing screen would
 * either have to hold that key or proxy every call through an action that does,
 * and the second is this file. A school-side version can be added later on top
 * of these functions; what it cannot be is a screen that reads the key.
 */

/* -------------------------------------------------------------------------- */
/* The credentials, read once per action                                      */
/* -------------------------------------------------------------------------- */

interface SharedMail {
  credentials: SesCredentials;
  /** The platform's own verified domain — what schools fall back to. */
  mailDomain: string | null;
  enabled: boolean;
}

function str(bag: Record<string, Json | undefined> | null, key: string): string | null {
  const value = bag?.[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * The shared SES account, or a sentence saying which half is missing.
 *
 * Read with the caller's own client rather than the service role: the RLS
 * policy on `platform_integrations` already says "super admins only", and a
 * console action that reaches past its own authorisation to read a credential
 * is how the next one ends up doing it without the `requireModule` above.
 */
async function sharedMail(): Promise<{ mail: SharedMail | null; error: string | null }> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('platform_integrations')
    .select('provider, is_enabled, config, secrets')
    .eq('kind', 'smtp')
    .maybeSingle();

  if (!data) {
    return { mail: null, error: 'No shared mail account has been configured yet.' };
  }
  if (data.provider !== SES_API_PROVIDER) {
    return {
      mail: null,
      error: `The shared mail account is set to "${data.provider}", which is not SES. Domain verification is an SES feature.`,
    };
  }

  const config = (data.config ?? {}) as Record<string, Json | undefined>;
  const secrets = (data.secrets ?? {}) as Record<string, Json | undefined>;

  const region = str(config, 'region');
  const accessKeyId = str(config, 'access_key_id');
  const secretAccessKey = str(secrets, 'secret_access_key');

  if (!region || !accessKeyId || !secretAccessKey) {
    return { mail: null, error: 'The shared SES account is missing a region or its access key.' };
  }

  return {
    mail: {
      credentials: {
        region,
        accessKeyId,
        secretAccessKey,
        configurationSet: str(config, 'configuration_set'),
      },
      mailDomain: str(config, 'mail_domain'),
      enabled: data.is_enabled,
    },
    error: null,
  };
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

export interface MailIdentityView {
  id: string;
  schoolId: string | null;
  schoolName: string | null;
  identity: string;
  verified: boolean;
  dkimStatus: string | null;
  dkimTokens: string[];
  lastCheckedAt: string | null;
  lastError: string | null;
}

export interface MailEstate {
  identities: MailIdentityView[];
  /** Null when the credentials do not work, or are not there yet. */
  account: SesAccount | null;
  accountError: string | null;
  mailDomain: string | null;
  /**
   * Bounces and complaints over the last week.
   *
   * On this screen rather than only on the monitoring page because it answers
   * the operator's version of the question — "is this ACCOUNT about to be
   * suspended" — which belongs beside the quota it shares a ceiling with. The
   * per-school version, "whose parent data is dirty", is on
   * /master/monitoring → Delivery.
   */
  reputation: Reputation;
}

/**
 * What the platform can send as today, and how close it is to its ceiling.
 *
 * The quota is read live rather than cached, and that is deliberate: it is the
 * single number the shared Gmail account could never be asked for, and the
 * whole reason a school stopped receiving mail on the 9th of September with
 * nothing anywhere to say why. A screen that showed a stale copy of it would
 * reproduce the original failure with extra steps.
 */
export async function readMailEstate(): Promise<ActionResult<MailEstate>> {
  try {
    await requireModule('integrations', 'view');
    const supabase = await createClient();

    const { mail, error: mailError } = await sharedMail();

    const [{ data: rows }, account, reputation] = await Promise.all([
      supabase
        .from('mail_identities')
        .select('*')
        .order('school_id', { ascending: true, nullsFirst: true }),
      mail ? getSesAccount(mail.credentials) : Promise.resolve(null),
      readReputation(168),
    ]);

    const schoolIds = (rows ?? [])
      .map((row) => row.school_id)
      .filter((id): id is string => id !== null);

    const { data: schools } = schoolIds.length
      ? await supabase.from('schools').select('id, name').in('id', schoolIds)
      : { data: [] as { id: string; name: string }[] };

    const nameById = new Map((schools ?? []).map((row) => [row.id, row.name]));

    return ok({
      identities: (rows ?? []).map((row: MailIdentityRow): MailIdentityView => ({
        id: row.id,
        schoolId: row.school_id,
        schoolName: row.school_id ? (nameById.get(row.school_id) ?? 'Unknown school') : null,
        identity: row.identity,
        verified: row.verified,
        dkimStatus: row.dkim_status,
        dkimTokens: row.dkim_tokens ?? [],
        lastCheckedAt: row.last_checked_at,
        lastError: row.last_error,
      })),
      account: account?.account ?? null,
      accountError: account?.error ?? mailError,
      mailDomain: mail?.mailDomain ?? null,
      reputation,
    });
  } catch (error) {
    return failed(error, { action: 'readMailEstate' });
  }
}

/* -------------------------------------------------------------------------- */
/* Registering and checking a domain                                          */
/* -------------------------------------------------------------------------- */

function normaliseDomain(raw: string): string | null {
  const value = raw.trim().toLowerCase().replace(/^@/, '');
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(value)) {
    return null;
  }
  return value;
}

/**
 * Ask SES for a domain and store the records the school has to publish.
 *
 * `schoolId` null registers the PLATFORM's own domain — the one every tenant
 * falls back to. That is the first identity anybody should create here, and
 * until it is verified no school without DNS of its own can send at all.
 *
 * ── Why the tokens are stored rather than fetched on demand ────────────────
 * Because the person who needs them is not the person holding this screen. The
 * operator registers the domain, copies three CNAMEs into an email, and a
 * school's IT department publishes them a week later and asks for them again.
 * Re-reading them from SES needs an access key that person must never have.
 */
export async function registerMailIdentity(
  schoolId: string | null,
  rawDomain: string,
): Promise<ActionResult<MailIdentityView>> {
  try {
    await requireModule('integrations', 'edit');

    const domain = normaliseDomain(rawDomain);
    if (!domain) {
      return fail('That is not a domain. Enter it on its own, such as mail.example.com, with no @ and no https.');
    }

    const { mail, error } = await sharedMail();
    if (!mail) return fail(error ?? 'The shared SES account is not configured.');

    const result = await createSesIdentity(mail.credentials, domain);
    if (!result.ok || !result.identity) {
      return fail(result.error ?? 'SES refused the domain.');
    }

    const supabase = await createClient();

    /*
      Read-then-write rather than `upsert(..., { onConflict: 'identity' })`.

      0412 makes the identity unique with an EXPRESSION index —
      `(lower(btrim(identity)))` — because DNS is case-insensitive. Postgres can
      only infer an arbiter from an index it can match, and a bare column name
      does not match an expression, so `on_conflict=identity` was rejected
      OUTRIGHT: "there is no unique or exclusion constraint matching the ON
      CONFLICT specification". Not on collision — on every call, because the
      arbiter is resolved while the statement is planned. Registering a domain
      therefore created the identity at AWS and then always failed to record it,
      leaving an identity that exists at Amazon and nowhere here.

      `normaliseDomain` has already lower-cased and trimmed, so the plain
      equality below finds exactly what the expression index protects. The
      window between the read and the write is still guarded by that index: a
      racing second registration raises 23505 and lands in `failed()` rather
      than writing a duplicate.
    */
    const row = {
      school_id: schoolId,
      identity: domain,
      identity_type: 'domain' as const,
      verified: result.identity.verified,
      dkim_status: result.identity.dkimStatus,
      dkim_tokens: result.identity.dkimTokens,
      last_checked_at: new Date().toISOString(),
      last_error: null,
    };

    const { data: existing } = await supabase
      .from('mail_identities')
      .select('id')
      .eq('identity', domain)
      .maybeSingle();

    const { data, error: writeError } = existing
      ? await supabase
          .from('mail_identities')
          .update(row)
          .eq('id', existing.id)
          .select('*')
          .single()
      : await supabase.from('mail_identities').insert(row).select('*').single();

    if (writeError) return failed(writeError, { action: 'registerMailIdentity' });

    await recordAudit({
      action: 'create',
      entityType: 'mail_identity',
      entityId: data.id,
      entityLabel: domain,
      after: { identity: domain, verified: data.verified },
      summary: `SES sending domain ${domain} registered`,
      schoolId: schoolId ?? undefined,
    });

    revalidatePath('/master/integrations');

    return ok({
      id: data.id,
      schoolId: data.school_id,
      schoolName: null,
      identity: data.identity,
      verified: data.verified,
      dkimStatus: data.dkim_status,
      dkimTokens: data.dkim_tokens ?? [],
      lastCheckedAt: data.last_checked_at,
      lastError: data.last_error,
    });
  } catch (error) {
    return failed(error, { action: 'registerMailIdentity' });
  }
}

/**
 * Ask SES where a domain stands now.
 *
 * Verification is DNS, so the answer changes without anybody touching this
 * application — which is exactly why the stored `verified` flag is a cache with
 * a timestamp beside it rather than a fact. This is the button that refreshes
 * it, and the sender picks the new answer up within a minute (see the memo on
 * `resolveMailSender`).
 */
export async function refreshMailIdentity(id: string): Promise<ActionResult<MailIdentityView>> {
  try {
    await requireModule('integrations', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('mail_identities')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (!row) return fail('That sending domain is no longer on file.');

    const { mail, error } = await sharedMail();
    if (!mail) return fail(error ?? 'The shared SES account is not configured.');

    const result = await getSesIdentity(mail.credentials, row.identity);

    const patch = result.ok && result.identity
      ? {
          verified: result.identity.verified,
          dkim_status: result.identity.dkimStatus,
          dkim_tokens: result.identity.dkimTokens,
          last_checked_at: new Date().toISOString(),
          last_error: null,
        }
      : {
          // The stored `verified` is NOT cleared on a failed check. SES being
          // unreachable for thirty seconds is a fact about the network, not
          // about the domain, and turning it into "this school can no longer
          // send" would stop mail that is working perfectly well.
          last_checked_at: new Date().toISOString(),
          last_error: (result.error ?? 'SES did not answer.').slice(0, 500),
        };

    const { data, error: writeError } = await supabase
      .from('mail_identities')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single();

    if (writeError) return failed(writeError, { action: 'refreshMailIdentity' });

    revalidatePath('/master/integrations');

    return ok({
      id: data.id,
      schoolId: data.school_id,
      schoolName: null,
      identity: data.identity,
      verified: data.verified,
      dkimStatus: data.dkim_status,
      dkimTokens: data.dkim_tokens ?? [],
      lastCheckedAt: data.last_checked_at,
      lastError: data.last_error,
    });
  } catch (error) {
    return failed(error, { action: 'refreshMailIdentity' });
  }
}

export async function forgetMailIdentity(id: string): Promise<ActionResult<null>> {
  try {
    await requireModule('integrations', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('mail_identities')
      .select('identity, school_id')
      .eq('id', id)
      .maybeSingle();

    const { error } = await supabase.from('mail_identities').delete().eq('id', id);
    if (error) return failed(error, { action: 'forgetMailIdentity' });

    await recordAudit({
      action: 'delete',
      entityType: 'mail_identity',
      entityId: id,
      entityLabel: row?.identity ?? id,
      before: row ? { identity: row.identity } : null,
      // Said plainly, because it is the consequence and not the act: the
      // identity stays verified AT AWS. This forgets it here, which drops the
      // school back to the platform domain on its next message.
      summary: `SES sending domain ${row?.identity ?? id} removed from this console (still verified at AWS)`,
      schoolId: row?.school_id ?? undefined,
    });

    revalidatePath('/master/integrations');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'forgetMailIdentity' });
  }
}

/* -------------------------------------------------------------------------- */
/* Proving it                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * One real message, down the whole path.
 *
 * Not `verifySes`, which only proves the key. This resolves a named school's
 * sender exactly as a fee reminder would, signs a real message and asks SES to
 * deliver it — which is the only way to find out the thing that actually goes
 * wrong: that the account authenticates happily and then refuses the envelope
 * because the identity behind that school's From address was never verified.
 */
export async function testSharedMail(
  schoolId: string,
  to: string,
): Promise<ActionResult<{ ref: string | null; sentAs: string; replyTo: string | null }>> {
  try {
    await requireModule('integrations', 'edit');

    const recipient = to.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient)) {
      return fail('Enter an address to send the test to.');
    }

    const supabase = await createClient();

    /*
      Read here rather than through `sharedMail()`, because this is the one
      action on this screen that is NOT an SES feature.

      `sharedMail()` refuses anything but SES on purpose — everything else it
      serves is domain identity and DKIM work, which only SES does. A test
      send is different: it answers "can the platform's account deliver mail",
      and that question is worth asking whichever provider is configured. When
      it could only be asked of SES, an operator moving the platform to another
      provider had no way to prove the new account before cutting schools over
      to it, which is the moment proof matters most.
    */
    const { data: row } = await supabase
      .from('platform_integrations')
      .select('provider, is_enabled, config, secrets')
      .eq('kind', 'smtp')
      .maybeSingle();

    if (!row) return fail('No shared mail account has been configured yet.');

    const sharedConfig = (row.config ?? {}) as Record<string, Json | undefined>;
    const sharedSecrets = (row.secrets ?? {}) as Record<string, Json | undefined>;
    const mailDomain = str(sharedConfig, 'mail_domain');
    const { data: school } = await supabase
      .from('schools')
      .select('name, code, email')
      .eq('id', schoolId)
      .maybeSingle();

    if (!school) return fail('That school is no longer on file.');

    // The same two-step `resolveMailSender` walks, repeated here rather than
    // imported: that function is `server-only` and reads with the service role,
    // and this action deliberately holds neither. Keeping them in step is what
    // the test is FOR — if they ever disagree, this test is the thing that
    // reports an address the real sender would not have used.
    const own = (school.email ?? '').trim().toLowerCase();
    const domain = own.includes('@') ? own.slice(own.indexOf('@') + 1) : '';

    /*
      Scoped to this school, exactly as `resolveMailSender` scopes it.

      This read used to ask only for `verified = true`, across every row in the
      table — so a domain another school had registered counted as this
      school's. Two things went wrong with that, and the second is the worse
      one.

      The test then reported a sender the real send would not have used, which
      is the one failure this action exists to catch and the reason the
      resolution is repeated here rather than imported. And the test message
      itself went out AS that other tenant's verified domain — one school
      sending as another school's address, from the master console, at the
      press of a button.

      Neither is reachable on this deployment today because no two schools share
      a mail domain. A trust running three schools on one domain is a normal
      customer, and then it is reachable on the first one.

      A row with a null `school_id` is the PLATFORM's identity and belongs to
      everybody; a row carrying a school belongs to that school alone.
    */
    const { data: identities } = await supabase
      .from('mail_identities')
      .select('identity')
      .or(`school_id.eq.${schoolId},school_id.is.null`)
      .eq('verified', true);

    const verified = new Set((identities ?? []).map((row) => row.identity.toLowerCase()));
    const slug = school.code.toLowerCase().replace(/[^a-z0-9]/g, '') || 'school';

    const sentAs =
      own && (verified.has(domain) || verified.has(own))
        ? own
        : mailDomain && own
          ? `${slug}@${mailDomain}`
          : own;

    if (!sentAs) {
      return fail(
        `${school.name} has no email address on its profile, so there is no sender and no reply address. Settings → School profile.`,
      );
    }

    const replyTo = sentAs === own ? null : own;

    // Named rather than hard-coded, so the toast, the audit line and the stored
    // `last_error` all say which account actually refused. An operator reading
    // "SES refused" about a Resend account looks in the wrong console.
    const providerLabel =
      row.provider === RESEND_PROVIDER
        ? 'Resend'
        : row.provider === SES_API_PROVIDER
          ? 'Amazon SES'
          : row.provider === 'kaleyra'
            ? 'Kaleyra'
            : row.provider;

    const message = {
      to: recipient,
      subject: `Test message from ${school.name}`,
      html: `<p>This is a test of the shared ${providerLabel} account.</p><p>It was sent as <strong>${sentAs}</strong>${
        replyTo ? ` with replies going to <strong>${replyTo}</strong>` : ''
      }. If you are reading it, ${school.name} can send email.</p>`,
      text: `This is a test of the shared ${providerLabel} account. Sent as ${sentAs}${
        replyTo ? `, replies to ${replyTo}` : ''
      }. If you are reading it, ${school.name} can send email.`,
      fromEmail: sentAs,
      fromName: school.name,
      replyTo,
    };

    let result: ProviderResult;

    if (row.provider === RESEND_PROVIDER) {
      const apiKey = str(sharedSecrets, 'api_key');
      if (!apiKey) return fail('The shared Resend account is missing its API key.');
      result = await sendResendEmail({ apiKey }, message);
    } else if (row.provider === 'kaleyra') {
      const sid = str(sharedConfig, 'sid');
      const apiKey = str(sharedSecrets, 'api_key');
      if (!sid || !apiKey) return fail('The shared Kaleyra account needs an account SID and an API key.');
      /*
        The one test on this screen that is worth MORE than a tick.

        Kaleyra's email path is a best reading of their API, not a confirmed
        one — `lib/messaging/kaleyra.ts` says so at the top. A real send is
        therefore the only way to learn whether `EMAIL_PATH` and the body shape
        are right, and the provider's own refusal is written into `last_error`
        where somebody can read it. That is exactly what this button is for.
      */
      result = await sendKaleyraEmail({ sid, apiKey, ...message });
    } else if (row.provider === SES_API_PROVIDER) {
      const region = str(sharedConfig, 'region');
      const accessKeyId = str(sharedConfig, 'access_key_id');
      const secretAccessKey = str(sharedSecrets, 'secret_access_key');
      if (!region || !accessKeyId || !secretAccessKey) {
        return fail('The shared SES account is missing a region or its access key.');
      }
      result = await sendSesEmail(
        {
          region,
          accessKeyId,
          secretAccessKey,
          configurationSet: str(sharedConfig, 'configuration_set'),
        },
        message,
      );
    } else {
      /*
        An SMTP provider on the shared row.

        Refused rather than attempted, and this is not laziness: the SMTP
        transport is `server-only` and authenticates with a password this action
        holds under the operator's own RLS, whereas the two API providers above
        take a key and a body. Wiring a third shape in to prove a configuration
        nobody on this deployment runs would be code with no reader. The send
        path handles it; this tester does not, and says so rather than printing
        a tick it did not earn.
      */
      return fail(
        `The shared mail account is set to "${row.provider}". This tester covers the API providers — Resend, Amazon SES and Kaleyra. Send a real message to prove an SMTP account.`,
      );
    }

    /*
      Stamp the row this test was a test OF.

      ── The deadlock this removes ──────────────────────────────────────────
      `moveSchoolsToSharedMail` refuses an account that is not `is_verified`,
      and says "Test the shared mail account first". The cutover button on the
      Email tab is disabled by the same flag. But nothing on this platform ever
      wrote `is_verified = true` onto the `platform_integrations` row of kind
      `smtp`: `recordTest` in actions.ts stamps `school_integrations` only, and
      `testChannel` — which does stamp the shared row — is typed
      `'sms' | 'whatsapp'` and never sees mail. Saving the credentials sets the
      flag to FALSE whenever the secret changes, and there it stayed.

      So the one button that ends the shared Gmail account could not be pressed,
      by anybody, ever; and the refusal named a test that did not do what it
      said. Found by reading the cutover's own precondition backwards rather
      than by pressing it — pressing it needs the AWS account this session does
      not have, which is exactly how this would have been discovered at eleven
      o'clock the night before launch instead.

      ── Why a failure clears the flag ──────────────────────────────────────
      The same rule `recordTest` uses for a school's own mail row, and for the
      same reason: this is an operator asking "does this account send?" out
      loud. An answer of "no" must not leave a green tick behind it. That is a
      different rule from `noteDeliveryOutcome`, which clears verification only
      on an authentication failure — a single message failing mid-campaign is a
      fact about a moment, and a deliberate test is not.

      `verified_at` moves only on success, so a failed test cannot be mistaken
      for an old successful one.
    */
    const now = new Date().toISOString();
    await supabase
      .from('platform_integrations')
      .update({
        is_verified: result.ok,
        verified_at: result.ok ? now : null,
        last_error: result.ok ? null : (result.error ?? `${providerLabel} refused the test message.`),
      })
      .eq('kind', 'smtp');

    await recordAudit({
      action: 'update',
      entityType: 'platform_integration',
      entityLabel: 'Email (SES)',
      summary: `Shared ${providerLabel} test message to ${recipient} as ${sentAs} — ${
        result.ok ? `accepted by ${providerLabel}` : 'refused'
      }`,
      schoolId,
    });

    revalidatePath('/master/integrations');

    if (!result.ok) return fail(result.error ?? `${providerLabel} refused the test message.`);

    return ok({ ref: result.ref, sentAs, replyTo });
  } catch (error) {
    return failed(error, { action: 'testSharedMail' });
  }
}

/* -------------------------------------------------------------------------- */
/* The cutover                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Move every school off its own mail row and onto the shared account.
 *
 * ── Why this is a button and not a migration ───────────────────────────────
 * Because it is an outage if it runs at the wrong moment. Four schools are
 * sending live mail through a Gmail account right now; deleting their rows
 * hands them to `platform_integrations`, and if that row is not yet a working
 * SES account they stop sending and nothing says so until a parent asks why
 * they got no fee reminder. A migration runs whenever it is applied. This runs
 * when somebody has looked at the screen and seen the account go green.
 *
 * ── The two refusals ───────────────────────────────────────────────────────
 * It will not run against a shared account that is switched off, and it will
 * not run against one that has never been verified. Both are the same mistake
 * caught at different stages, and both are worth being rude about: the whole
 * value of this action is that it is reversible only by re-typing four hundred
 * credentials nobody has written down.
 *
 * ── What a school keeps ────────────────────────────────────────────────────
 * Its sender. `schools.email` is untouched, so every school goes on sending as
 * the address its parents already know — through SES instead of Gmail, from a
 * verified identity if it has one and from the platform domain with Reply-To
 * the office if it does not. That is the "keeping per-school senders" part, and
 * it needs no work here because the sender never lived in these rows.
 */
export async function moveSchoolsToSharedMail(): Promise<
  ActionResult<{ moved: number; schools: string[] }>
> {
  try {
    await requireModule('integrations', 'edit');

    const supabase = await createClient();
    const { data: shared } = await supabase
      .from('platform_integrations')
      .select('is_enabled, is_verified, provider')
      .eq('kind', 'smtp')
      .maybeSingle();

    if (!shared?.is_enabled) {
      return fail(
        'Switch the shared mail account on first. Moving schools onto an account that is off stops their mail immediately.',
      );
    }
    if (!shared.is_verified) {
      return fail(
        'Test the shared mail account first. It has never sent a message, and moving every school onto it unverified is how a whole platform goes quiet at once.',
      );
    }

    const { data: rows } = await supabase
      .from('school_integrations')
      .select('id, school_id, provider')
      .eq('kind', 'smtp');

    if (!rows?.length) {
      return ok({ moved: 0, schools: [] });
    }

    const { data: schools } = await supabase
      .from('schools')
      .select('id, name')
      .in('id', rows.map((row) => row.school_id));

    const nameById = new Map((schools ?? []).map((row) => [row.id, row.name]));

    const { error } = await supabase.from('school_integrations').delete().eq('kind', 'smtp');
    if (error) return failed(error, { action: 'moveSchoolsToSharedMail' });

    // One audit row per school, in that school's own book. A single platform
    // row would record the act and hide it from the four tenants it changed —
    // and 0147 exists precisely because that was once the behaviour.
    await Promise.all(
      rows.map((row) =>
        recordAudit({
          action: 'delete',
          entityType: 'school_integration',
          entityId: row.id,
          entityLabel: 'mail account',
          before: { kind: 'smtp', provider: row.provider },
          after: null,
          summary:
            'Moved onto the shared SES account. The school keeps its own sender address, and only the account behind it has changed.',
          schoolId: row.school_id,
        }),
      ),
    );

    revalidatePath('/master/integrations');

    return ok({
      moved: rows.length,
      schools: rows.map((row) => nameById.get(row.school_id) ?? 'Unknown school'),
    });
  } catch (error) {
    return failed(error, { action: 'moveSchoolsToSharedMail' });
  }
}
