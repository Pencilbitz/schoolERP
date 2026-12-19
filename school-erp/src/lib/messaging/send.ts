import 'server-only';

export { unsendableReason } from '@/lib/messaging/unsendable';
export type { ChannelReadiness } from '@/lib/messaging/unsendable';

import type { ChannelReadiness } from '@/lib/messaging/unsendable';
import { createAdminClient } from '@/lib/supabase/server';
import { sendKaleyraEmail, sendKaleyraSms, type ProviderResult } from '@/lib/messaging/kaleyra';
import { sendSpringEdgeSms } from '@/lib/messaging/springedge';
import {
  isSendableWhatsappProvider,
  sendWhatsapp as sendViaMeta,
  type WhatsappMedia,
} from '@/lib/messaging/whatsapp';
import { RESEND_PROVIDER } from '@/lib/messaging/resend-provider';
import { sendResendEmail } from '@/lib/messaging/resend';
import { SES_API_PROVIDER } from '@/lib/messaging/ses-provider';
import { sendSesEmail, type SesCredentials } from '@/lib/messaging/ses';
import { sendSmtpEmail } from '@/lib/messaging/smtp';
import { isFcmConfigured, sendFcmMulticast } from '@/lib/messaging/fcm';
import { SECRET_PURPOSES } from '@/lib/messaging/secret-purposes';
import { logPreview, maskSecrets, smsCredits } from '@/lib/messaging/preview';
import { smsText } from '@/lib/messaging/sms-text';
import type { Json } from '@/types/database';

/**
 * Sending, and writing down that you sent it.
 *
 * ── Why the service role ────────────────────────────────────────────────────
 * `school_integrations` is admin-only by RLS, and rightly: it holds API keys.
 * But the person who approves an admission is a front-desk clerk, and they must
 * be able to cause a message to be sent without being able to read the key that
 * sends it. So the credentials are read in the Node process with the service
 * role and never leave it — no action returns them, no prop carries them. What
 * the clerk sees instead is `message_log`, which says what was sent and to
 * whom and nothing about how.
 *
 * That makes this module the boundary. Every function here is called from a
 * server action that has ALREADY authorised its caller; nothing in this file
 * re-checks, because it cannot see who is asking. Do not export a function from
 * here that takes a school id from a request payload.
 *
 * ── Why nothing throws ──────────────────────────────────────────────────────
 * A failed SMS must not fail the approval it accompanies. The school has
 * approved the family either way, and rolling that back because a gateway was
 * down would be the application choosing the less useful of two truths. Every
 * function returns an outcome, the caller shows it, and the row in the log is
 * what makes it recoverable.
 */

/**
 * `push` joined this list when push got a provider.
 *
 * `message_log.channel` and `message_outbox.channel` have both allowed it since
 * they were written — this type was the only thing that disagreed, which is why
 * every push path in the product could be typed but never sent.
 */
export type MessageChannel = 'sms' | 'email' | 'whatsapp' | 'push';

/**
 * Which registration a message should be sent under.
 *
 * ── Why this is a shape and not a string ──────────────────────────────────
 * Two different things were being passed through one `templateKey` parameter
 * and only one of them worked.
 *
 *  * A BUILT-IN message — the fee reminder, the parent login, the exam result —
 *    has fixed text published on the integrations screen. The school registers
 *    that text once and pastes the id it gets back into `config.dlt_templates`,
 *    under a key this code chose (`fee_dues`). The caller knows the KEY.
 *  * A message the school WROTE — a campaign, an alert, an admission letter —
 *    carries its own registration on its `communication_templates` row. The
 *    caller already holds the ID.
 *
 * Both were handed to `sendSms` as a bare string and both were looked up in
 * `config.dlt_templates`. So the second kind missed — a real DLT id is not a
 * key in that bag — and every school-registered template silently sent with no
 * registration at all: accepted by the gateway, dropped by the carrier, `sent`
 * in the log, nothing on the phone. That is the exact failure this whole module
 * is written to make impossible, and it was reachable from every compose box.
 *
 * Naming the two cases makes the mistake unspellable.
 */
export type SmsRegistration =
  /** A built-in message. The id lives in `config.dlt_templates[key]`. */
  | { key: string }
  /** A template the school registered itself. The id is already resolved. */
  | { id: string | null }
  /**
   * An AUTHENTICATION message: a login credential, a password reset, an OTP.
   *
   * -- Why this is a third case and not a `key` with a flag ------------------
   * Because it resolves the SENDER differently as well as the template, and the
   * two cannot be decided separately. Under DLT a content template is
   * registered by a principal entity against a HEADER; using one entity's
   * header with another's template id is not refused — the gateway accepts it,
   * returns success, and the carrier drops the message. So "whose registration
   * is this" has to be answered once, for both halves, which is what makes it a
   * case of its own rather than a modifier on an existing one.
   *
   * -- What it means ---------------------------------------------------------
   * The PLATFORM's registration by default, and the school's only if the school
   * has one of its own (`schools.auth_sms_sender_id`). 0492 has the reasoning;
   * the short version is that a school provisioned this morning has no DLT
   * registration, and the messages that get somebody INTO the system are
   * exactly the ones that cannot wait for a statutory process to complete.
   *
   * `key` is the same key `{ key }` uses — `staff_login`, `password_reset_code`
   * — so a school that DOES override looks its id up in its own bag under the
   * name the platform uses.
   */
  | { authKey: string };

/**
 * The approved WhatsApp template a message goes out as.
 *
 * Meta delivers free-form text only inside a 24-hour window the PARENT opened,
 * which is never true of anything a school sends. Outside it, only an approved
 * template is delivered — so this is not a refinement, it is the difference
 * between arriving and being refused.
 *
 * `name` absent falls back to the one configured for the school on the
 * integrations screen, which is what a school with a single generic template
 * has. A school that registered a template PER MESSAGE names it here, and that
 * wins — otherwise the templates screen would collect approvals that nothing
 * ever sends under.
 */
export interface WhatsappTemplate {
  name?: string | null;
  /** The language code it was approved under. Falls back to the school's. */
  language?: string | null;
  /**
   * Send as plain text, with no template at all — not even the school's
   * default. Only for a reply inside the 24-hour window the parent opened;
   * anywhere else WhatsApp refuses it (131047).
   * Allowed while the account's sending switch is off — see `sendWhatsapp`.
   */
  freeForm?: boolean;
  /**
   * With `freeForm`: send this file, with the body as its caption (0680). The
   * log records it as "📎 <name>" and the caption.
   */
  media?: (WhatsappMedia & { label?: string | null }) | null;
}

export interface SendOutcome {
  channel: MessageChannel;
  /** skipped = nothing configured, or nobody to send to. A setup gap. */
  status: 'sent' | 'failed' | 'skipped';
  /** A sentence for a person: shown in a toast, stored in the log. */
  detail: string;
  /**
   * The provider's own code for a refusal, where it publishes one (0440).
   *
   * Carried out of the adapter untouched so the drain worker can tell "this
   * number has no WhatsApp account" — fall back to SMS now — from "the gateway
   * is busy" — wait and try again. Those are the same English sentence and
   * completely different decisions. Null on every provider that supplies no
   * code, and on every success.
   */
  code?: string | null;
}

interface Target {
  schoolId: string;
  /** Who caused it — for the log, not for authorisation. */
  actorId?: string | null;
  purpose: string;
  entityType?: string | null;
  entityId?: string | null;
  /**
   * The `message_outbox` row this send is being made for (0435).
   *
   * Set by the drain worker and by nothing else. It is what lets a worker that
   * comes back after a kill ask "did this one already go?" instead of sending
   * it a second time — see `outbox-drain.ts`. An inline sender leaves it null,
   * which is the honest answer: there is no queued message behind it.
   */
  outboxId?: string | null;
  /**
   * Who this message is FOR, and under which hat (0517).
   *
   * `recipient` is the address the gateway was handed, and an address is not a
   * person: `eduorbiqtech@gmail.com` is a staff member AND a student on this
   * database, `deepakvj1810@gmail.com` is a guardian and a staff member and a
   * student. Matching the Inbox on the address alone therefore filed a note
   * about somebody's child under their own name as a teacher, with nothing on
   * the row able to tell the two apart.
   *
   * Both are optional and stay null where the sender genuinely does not know —
   * a guardian with no login, a student, an applicant who is not yet anybody.
   * Null means "not recorded", never "not addressed".
   */
  recipientProfileId?: string | null;
  recipientKind?: 'staff' | 'guardian' | 'student' | 'applicant' | 'other' | null;
  /**
   * This body is a secret, so keep it out of the log entirely (0491).
   *
   * -- The hole this closes -------------------------------------------------
   * `redact()` below masks runs of eight or more capitals and digits, which
   * covers a generated password and does NOT cover a six-digit reset code. A
   * password-reset OTP sent without this flag lands in `message_log.preview` in
   * plain sight, and that table is readable by every member of the school with
   * the communication module — so an office clerk could start a reset on the
   * principal's account, read the code out of the log, and take the account.
   *
   * The row is still written: "a reset code went to this number at 10:04" is
   * exactly what an administrator needs when somebody says nothing arrived, and
   * it is the only place that answer exists. It is the SECRET that is dropped:
   * since 0633 the preview keeps the message's words with every code, password
   * and link replaced (`maskSecrets` in `preview.ts`), so the log can say which
   * message went without saying anything that opens an account.
   */
  secret?: boolean;
}

/* -------------------------------------------------------------------------- */
/* Configuration                                                              */
/* -------------------------------------------------------------------------- */

interface Integration {
  provider: string;
  enabled: boolean;
  config: Record<string, Json | undefined>;
  secrets: Record<string, Json | undefined>;
  /** Whether this came from the platform's shared account (0309). */
  shared: boolean;
}

/**
 * The account this school sends on.
 *
 * ── The resolution order, and why it is this way round ────────────────────
 * A school's OWN row wins; the platform's shared account (0309) is the
 * fallback. Both directions of that matter:
 *
 *   * A tenant that brought its own gateway account — or was configured before
 *     the shared account existed — keeps sending on exactly what it always did.
 *     Nothing an operator does to the shared key can reach it.
 *   * A school with no row of its own uses the platform's. That is now the
 *     normal case: provisioning a school involves no credential step at all,
 *     and it can send the moment it states a sender header on its own profile.
 *
 * ── Why a school row is taken WHOLE, or not at all ────────────────────────
 * A row that took its provider from one place and its API key from another is
 * a configuration nobody can reason about at three in the morning when nothing
 * is arriving. So a school row that exists is used entire, including a disabled
 * one — a school switched off deliberately must not silently fall through to
 * the shared account and start sending again.
 */
/**
 * The same short memory the sender resolution has, for the same reason.
 *
 * ── The cost this removes ──────────────────────────────────────────────────
 * `loadIntegration` is one or two reads and it runs PER MESSAGE. A fee reminder
 * to four hundred families asked which gateway the school uses four hundred
 * times and got four hundred identical answers; at this plan's 500k–1M messages
 * a day it is a million queries to learn one row. SCALE-PLAN.md names it as
 * OI-25, and the sender beside it was memoised while this was not.
 *
 * ── Why sixty seconds, matching the sender ─────────────────────────────────
 * Because an operator changing a gateway sits watching the send screen, and a
 * longer memory would mean fixing a dead credential and then watching the app
 * go on failing — which reads as the fix not working. A minute collapses a
 * campaign into one read and is short enough that nobody notices it.
 *
 * ── What it is safe to hold ────────────────────────────────────────────────
 * The row is keyed by school AND kind, so one school's credentials can never be
 * handed to another. `null` is cached too: a school with no integration and no
 * platform fallback is a stable fact for the minute, and not caching it would
 * leave the one case that reads twice per message reading twice per message.
 */
const INTEGRATION_TTL_MS = 60_000;
const integrationCache = new Map<string, { at: number; value: Integration | null }>();

async function loadIntegration(
  schoolId: string,
  kind: 'sms' | 'smtp' | 'whatsapp',
): Promise<Integration | null> {
  const key = `${schoolId}:${kind}`;
  const held = integrationCache.get(key);
  if (held && Date.now() - held.at < INTEGRATION_TTL_MS) return held.value;

  const supabase = createAdminClient();

  const { data: own } = await supabase
    .from('school_integrations')
    .select('provider, is_enabled, config, secrets')
    .eq('school_id', schoolId)
    .eq('kind', kind)
    .maybeSingle();

  if (own) {
    const value: Integration = {
      provider: own.provider,
      enabled: own.is_enabled,
      config: (own.config ?? {}) as Record<string, Json | undefined>,
      secrets: (own.secrets ?? {}) as Record<string, Json | undefined>,
      shared: false,
    };
    integrationCache.set(key, { at: Date.now(), value });
    return value;
  }

  const { data: shared } = await supabase
    .from('platform_integrations')
    .select('provider, is_enabled, config, secrets')
    .eq('kind', kind)
    .maybeSingle();

  if (!shared) {
    integrationCache.set(key, { at: Date.now(), value: null });
    return null;
  }

  const value: Integration = {
    provider: shared.provider,
    enabled: shared.is_enabled,
    config: (shared.config ?? {}) as Record<string, Json | undefined>,
    secrets: (shared.secrets ?? {}) as Record<string, Json | undefined>,
    shared: true,
  };
  integrationCache.set(key, { at: Date.now(), value });
  return value;
}

/**
 * The Spring Edge API key a school's SMS goes out on, found the way a send
 * finds it: the school's own row first, the platform's shared account after.
 *
 * Used to ask Spring Edge what became of a message (`springedge-poll.ts`).
 * Null when the school's SMS is no longer on Spring Edge, or has no key. A
 * disabled row still answers, because a message it sent earlier can still be
 * looked up.
 */
export async function springEdgeApiKeyFor(schoolId: string): Promise<string | null> {
  const integration = await loadIntegration(schoolId, 'sms');
  if (!integration || integration.provider !== 'springedge') return null;
  return text(integration.secrets, 'api_key');
}

/**
 * The Spring Edge API key a school's WhatsApp goes out on: the WhatsApp row's
 * own key, else the SMS key (Spring Edge issues one key for both). Null when
 * the school's WhatsApp is not on Spring Edge. Used by the WhatsApp sweep in
 * `springedge-poll.ts`.
 */
export async function springEdgeWhatsappKeyFor(schoolId: string): Promise<string | null> {
  const integration = await loadIntegration(schoolId, 'whatsapp');
  if (!integration || integration.provider !== 'springedge') return null;
  return text(integration.secrets, 'access_token') || (await springEdgeApiKeyFor(schoolId));
}

/**
 * Forget a school's gateway immediately.
 *
 * Called when somebody saves an integration, so the screen that just changed it
 * does not spend a minute testing the old one — the same read-your-own-writes
 * problem `updateTag` solves for the portal caches.
 *
 * `kind` is a plain string rather than the three this file sends by, because the
 * caller saves every `IntegrationKind` — `payment` and `storage` included — and
 * a kind this cache has never held simply deletes nothing.
 */
export function forgetIntegration(schoolId: string, kind?: string): void {
  if (kind) {
    integrationCache.delete(`${schoolId}:${kind}`);
    return;
  }
  for (const key of integrationCache.keys()) {
    if (key.startsWith(`${schoolId}:`)) integrationCache.delete(key);
  }
}

function text(bag: Record<string, Json | undefined>, key: string): string | null {
  const value = bag[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * The address a school's mail goes out as.
 *
 * ── The school's own profile decides, not the operator ─────────────────────
 * One mail server is shared by every school on the platform — same host, same
 * credentials, edited once in the master console. The only per-school part of
 * sending is WHO IT COMES FROM, and that is asked for in the one place the
 * school itself can reach: Settings → School profile. Whatever address a school
 * states there is the address its parents see and reply to.
 *
 * So `schools.email` WINS. `config.from_email` survives only as a fallback for
 * a school that has stated nothing yet, and for tenants configured before the
 * sender moved onto the profile — without it those schools would silently stop
 * sending the day this changed.
 *
 * ── The constraint this cannot fix ─────────────────────────────────────────
 * A mail server will not relay as any address you name. Gmail sends only as the
 * account that authenticated or a verified "Send mail as" alias, and SES only
 * as a verified domain; anything else is refused at the envelope with a 5xx. So
 * a school stating an address its provider has never heard of produces a FAILED
 * row in `message_log` carrying the provider's own sentence — which is the
 * honest outcome, and the reason the settings screen offers a test send.
 *
 * ── Why the name matters too ───────────────────────────────────────────────
 * This used to fall back to the literal string `'School'`, so a school that
 * had not filled in a sender name sent mail from "School" — which is both
 * useless and the sort of thing a spam filter scores. The school's own name is
 * always known, so there is no reason to ever send as anything less.
 */
async function senderIdentity(
  schoolId: string,
  config: Record<string, Json | undefined>,
): Promise<{ email: string | null; name: string }> {
  // Always read. There is no short-circuit on the stored config any more,
  // because the profile is the authority and reading it second would make the
  // stale answer the fast one.
  const profile = await schoolProfile(schoolId);

  return {
    email: (profile?.email?.trim() || null) ?? text(config, 'from_email'),
    name: profile?.name ?? text(config, 'from_name') ?? 'School',
  };
}

/**
 * The header a school's SMS goes out as.
 *
 * The school's own header, from Settings → School profile, when it has one.
 * Otherwise `config.sender_id` — which on the shared account is the company's
 * DEFAULT header, set once on Master → Integrations → Shared accounts and used
 * by every school that has not stated its own, new schools included.
 *
 * ── The failure this cannot detect ────────────────────────────────────────
 * A sender ID must be registered on the DLT portal against the entity that owns
 * the gateway account. An unregistered one is not refused — the gateway accepts
 * the request, returns success, and the CARRIER drops the message with no
 * notification to anybody. So a `sent` row in `message_log` means the gateway
 * took it, never that a phone buzzed, and no amount of validation here can
 * close that gap. It is why the profile screen says where a real one comes
 * from rather than just checking the length.
 */
async function smsSenderId(
  schoolId: string,
  config: Record<string, Json | undefined>,
): Promise<string | null> {
  const profile = await schoolProfile(schoolId);
  return (profile?.sms_sender_id?.trim() || null) ?? text(config, 'sender_id');
}

/**
 * Whose DLT registration an AUTHENTICATION message goes out on (0492).
 *
 * Returns the header AND where to look the template id up, because those two
 * are one decision: a header registered by one principal entity with a template
 * id registered by another is accepted by the gateway and dropped by the
 * carrier, with `sent` in the log and nothing on the phone.
 *
 * -- The order, and why it is this way round --------------------------------
 *  1. `schools.auth_sms_sender_id` — the school's own registration for these
 *     messages. A school that went through the DLT process should use what it
 *     registered; its header is its name in a parent's message list.
 *  2. The PLATFORM's own header, which is the default and the reason 0492
 *     exists. Only meaningful when this school is actually sending on the
 *     platform's account — our header is not registered on a gateway account
 *     somebody else owns, so it is offered only when `shared`.
 *  3. The school's ordinary header. Reached by a school that brought its own
 *     gateway and did not fill in an auth override, which is the pre-0492
 *     behaviour and correct for them: their account, their entity, their
 *     header.
 */
/**
 * The school's own auth registration, read SEPARATELY from `schoolProfile`.
 *
 * -- Why it is not two more columns on that select -------------------------
 * Because `schoolProfile` is on the path of every email and every SMS this
 * platform sends, and PostgREST answers a select naming a column that does not
 * exist with an error and no rows. Adding 0492's columns there would mean that
 * between deploying this code and running the migration, `schoolProfile`
 * returns null for every school — and every message, of every kind, loses its
 * sender and is skipped with "This school has no SMS sender ID". A schema
 * migration and a deploy are two events, in some order, with a gap; a total
 * messaging outage must not live in that gap.
 *
 * Read here, it is one small query on the auth path alone, and a database that
 * has not had 0492 applied yet degrades to exactly the pre-0492 behaviour
 * instead of to silence.
 */
async function ownAuthRegistration(schoolId: string): Promise<{
  sender: string | null;
  templates: Record<string, Json | undefined>;
} | null> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from('schools')
    .select('auth_sms_sender_id, auth_sms_dlt_templates')
    .eq('id', schoolId)
    .maybeSingle();

  const sender = data?.auth_sms_sender_id?.trim() || null;
  if (!sender) return null;

  return {
    sender,
    // Their header, so their ids. Empty is the ordinary case and is fine:
    // Spring Edge carries no template id at all and matches on the body.
    templates: (data?.auth_sms_dlt_templates ?? {}) as Record<string, Json | undefined>,
  };
}

async function authSmsRegistration(
  schoolId: string,
  integration: Integration,
): Promise<{ sender: string | null; templates: Record<string, Json | undefined> }> {
  const own = await ownAuthRegistration(schoolId);
  if (own) return own;

  if (integration.shared) {
    const platform = text(integration.config, 'auth_sender_id');
    // `integration.config` IS the platform's config when `shared`, so the
    // template bag beside this header is the platform's own.
    if (platform) {
      return {
        sender: platform,
        templates: (integration.config.dlt_templates ?? {}) as Record<string, Json | undefined>,
      };
    }
  }

  const profile = await schoolProfile(schoolId);
  return {
    sender: (profile?.sms_sender_id?.trim() || null) ?? text(integration.config, 'sender_id'),
    templates: (integration.config.dlt_templates ?? {}) as Record<string, Json | undefined>,
  };
}

/**
 * The per-school identity fields, in one read.
 *
 * `code` is here for the SES sender: a school without its own verified domain
 * sends as `<code>@<platform domain>`, and the code is the only per-school
 * string that is unique by constraint and stable for the life of the tenant.
 * See `resolveMailSender`.
 */
async function schoolProfile(schoolId: string): Promise<{
  name: string;
  code: string;
  email: string | null;
  sms_sender_id: string | null;
} | null> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from('schools')
    .select('name, code, email, sms_sender_id')
    .eq('id', schoolId)
    .maybeSingle();
  return data ?? null;
}

/* -------------------------------------------------------------------------- */
/* Addresses this platform must not write to again                            */
/* -------------------------------------------------------------------------- */

/**
 * Has this address bounced permanently, or complained about this school?
 *
 * ── Why a send is refused rather than attempted ────────────────────────────
 * AWS measures an SES account's bounce rate as a rolling percentage of recent
 * sending, and suspends the account above roughly 5% — for every school on it
 * at once. A mailbox that does not exist will not start existing, so every
 * re-attempt is a bounce this platform chose to cause. The first bulk run
 * against a school's parent data WILL bounce; what decides whether that ends
 * the platform is whether the second run repeats it.
 *
 * ── Why the answer is not cached ───────────────────────────────────────────
 * It cannot be. The list has no useful upper bound — the target is 25 million
 * addresses — and the entry that matters is the one added thirty seconds ago by
 * the bounce that arrived mid-campaign. This is one indexed point lookup on a
 * unique index, which is the cheapest correct thing available.
 *
 * It is still a query per message, and it joins `loadIntegration` in that
 * category. Sessions E/G should hoist both to once per campaign; see
 * `SCALE-LOG.md`.
 *
 * ── Why a failure to check is a failure to send ────────────────────────────
 * Every other doubt in this module resolves towards sending — a lost log row
 * must not turn a delivered message into a failed one. This one resolves the
 * other way. A read that errors leaves us unable to say whether this address is
 * one we have already been told to stop writing to, and guessing wrong costs
 * the whole platform's ability to send rather than one message.
 */
async function isSuppressed(
  schoolId: string,
  address: string,
): Promise<{ blocked: boolean; reason: string | null }> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('mail_suppressions')
    .select('reason, detail, school_id')
    // Platform-wide (a hard bounce) OR this school's own (a complaint). A
    // complaint against another school is deliberately not matched — see 0427.
    .eq('address', address.trim().toLowerCase())
    .or(`school_id.is.null,school_id.eq.${schoolId}`)
    .limit(1)
    .maybeSingle();

  if (error) {
    return { blocked: true, reason: 'The suppression list could not be read.' };
  }
  if (!data) return { blocked: false, reason: null };

  return {
    blocked: true,
    reason:
      data.reason === 'complaint'
        ? 'This address reported a previous message from this school as spam. It is suppressed.'
        : data.reason === 'hard_bounce'
          ? `This address does not exist — a previous message bounced permanently${
              data.detail ? ` (${data.detail})` : ''
            }.`
          : 'This address is on the suppression list.',
  };
}

/* -------------------------------------------------------------------------- */
/* The SES sending identity                                                   */
/* -------------------------------------------------------------------------- */

export interface MailSender {
  /** The envelope From. An address SES has verified, or the attempt fails. */
  email: string | null;
  name: string;
  /** Where a parent's reply lands. Null when it is the same as `email`. */
  replyTo: string | null;
  /**
   * How the address was arrived at — for the console, and for the log.
   *
   * `unverified` is a REFUSAL, not a route: the school has stated an address
   * and SES has not verified it, so there is nothing legitimate to send as.
   * It is distinct from `profile-only` (no address stated at all) because the
   * two need different sentences — one is "tell us your address", the other is
   * "go and click the link your provider sent you".
   *
   * `own-account` is the school sending through mail credentials it supplied
   * itself. There is no verification step and none is wanted: the server that
   * accepted those credentials is the authority on what they may send as, and
   * this platform second-guessing it would only refuse sends that work.
   */
  via: 'own-domain' | 'platform-domain' | 'profile-only' | 'unverified' | 'own-account';
  /** The school code, stamped on the message so its bounces come home. */
  code: string | null;
}

/**
 * A short memory, because the answer is the same for every parent in a class.
 *
 * ── The cost this removes ──────────────────────────────────────────────────
 * Resolving the sender reads two tables. A fee reminder to four hundred
 * families resolved it four hundred times, for four hundred identical answers,
 * against a database whose connection budget is the thing this whole plan is
 * about. One minute of memory turns that into one read.
 *
 * ── Why sixty seconds and not an hour ──────────────────────────────────────
 * Because the cached fact includes which identity is verified, and verification
 * is the thing an operator sits watching a screen for. An hour would mean
 * publishing the DNS records, seeing SES go green, and then watching the app
 * ignore it — which reads as the feature not working. A minute is long enough
 * to collapse a campaign and short enough that nobody notices it.
 *
 * Per process, so a deployment running many functions holds many copies. That
 * is fine: they converge within the minute, and none of them can be wrong in a
 * way that sends mail from another school.
 */
const SENDER_TTL_MS = 60_000;
const senderCache = new Map<string, { at: number; value: MailSender }>();

/**
 * The address a school's SES mail leaves from.
 *
 * ── Two ways to have an address, in this order ─────────────────────────────
 * 1. The school's OWN domain, once `mail_identities` says SES has verified it.
 *    Then the From address is the one the school states on its own profile, the
 *    mail is DKIM-signed by the school's own DNS, and a parent's mail client
 *    shows no trace of this software. That is the best deliverability there is,
 *    and it costs the school's IT department three CNAME records.
 * 2. The platform's verified domain, as `<school code>@<platform domain>`, with
 *    Reply-To the school's own office address. Nothing to publish, nothing to
 *    wait for: a school provisioned this morning sends this afternoon.
 *
 * ── Why the reply address matters more than it looks ───────────────────────
 * Under (2) the parent sees an address that is not the school's, and the ONLY
 * thing that makes that acceptable is that pressing Reply reaches the office.
 * So a school with no address on its profile does not get a platform sender —
 * it gets nothing, and `configuredChannels` reports email as unavailable. A
 * fee reminder a parent cannot answer is worse than a fee reminder not sent,
 * because the school believes it was delivered.
 *
 * ── Why the local part is the school code ──────────────────────────────────
 * It is unique by database constraint, stable for the life of the tenant, and
 * short enough to read. Anything derived from the NAME would collide the day
 * two Greenwoods sign up — which has already happened on this deployment.
 *
 * ── Why this one is exported and `configuredChannels` stays a boolean ──────
 * Session C's acceptance test has to assert that one school sends from its own
 * verified domain and another from the platform fallback, each with the right
 * Reply-To. There is no way to check that from the outside: the From address is
 * decided here and then sealed into MIME. So the resolver is exported and
 * `scripts/load/ses-acceptance.mjs` asks it directly.
 *
 * It is safe to export where `configuredChannels` is not, and the difference is
 * not a judgement call: what comes back is the envelope of every email the
 * school already sends — an address a parent reads off the message. It carries
 * no key, no host and no provider. `configuredChannels` stays booleans-only
 * because ITS richer shape would have been the credential.
 */
export async function resolveMailSender(
  schoolId: string,
  config: Record<string, Json | undefined>,
): Promise<MailSender> {
  const cached = senderCache.get(schoolId);
  if (cached && Date.now() - cached.at < SENDER_TTL_MS) return cached.value;

  const supabase = createAdminClient();

  const [profile, { data: identities }] = await Promise.all([
    schoolProfile(schoolId),
    supabase
      .from('mail_identities')
      .select('identity, verified')
      .or(`school_id.eq.${schoolId},school_id.is.null`)
      .eq('verified', true),
  ]);

  const own = (profile?.email ?? '').trim().toLowerCase();
  const domain = own.includes('@') ? own.slice(own.indexOf('@') + 1) : '';
  const name = profile?.name ?? text(config, 'from_name') ?? 'School';

  const verified = new Set(
    (identities ?? []).map((row) => row.identity.trim().toLowerCase()),
  );

  let value: MailSender;

  if (own && (verified.has(domain) || verified.has(own))) {
    // The school's own address is verified. Nothing to rewrite, and no
    // Reply-To needed — it would name the same mailbox twice.
    value = { email: own, name, replyTo: null, via: 'own-domain', code: profile?.code ?? null };
  } else {
    const platformDomain = text(config, 'mail_domain')?.toLowerCase() ?? null;
    const slug = (profile?.code ?? '').toLowerCase().replace(/[^a-z0-9]/g, '') || 'school';

    value =
      platformDomain && own
        ? {
            email: `${slug}@${platformDomain}`,
            name,
            replyTo: own,
            via: 'platform-domain',
            code: profile?.code ?? null,
          }
        : /*
            Nothing verified, so nothing is sent.

            This used to hand SES the school's stated address anyway and let it
            refuse in its own words, on the reasoning that AWS names the
            unverified identity and a sentence written here would not. That was
            right when an operator was watching a console and wrong as a product
            rule: it spends a signed API call and a `failed` row in
            `message_log` to discover something already known locally — that
            this school has no verified sender — and it does it once per
            recipient. A class-wide fee reminder became four hundred refusals.

            The platform sends nothing as itself. A school mails its parents
            from an address it has verified, or it does not mail them yet, and
            the screen that fixes it is Settings → Mail sender.

            `email: null` routes both cases to the `skipped` branch in
            `sendEmail`, which records a reason a person can act on and never
            reaches AWS.
          */
          {
            email: null,
            name,
            replyTo: null,
            via: own ? 'unverified' : 'profile-only',
            code: profile?.code ?? null,
          };
  }

  senderCache.set(schoolId, { at: Date.now(), value });
  return value;
}

/**
 * The address a school sends as on ITS OWN mail account.
 *
 * ── Why this does not go through the verification cascade ──────────────────
 * Because there is nothing here to verify. A school on its own row handed over
 * a host, a username and a password, and the server that accepted them has
 * already decided what those credentials may send as — a mailbox on the
 * school's own domain, or a Gmail account authenticated with its own App
 * Password. Asking `mail_identities` whether THIS platform has verified the
 * address would refuse sends that work perfectly, for a reason that belongs to
 * a different account entirely.
 *
 * ── Why it is shaped like `resolveMailSender` and not like `senderIdentity` ─
 * So the caller has one type and one refusal path. The two resolvers answer
 * the same question for two different kinds of account, and the moment they
 * returned different shapes the send path grew a branch for each — which is
 * how the SES path came to apply the cascade while the SMTP path beside it
 * silently did not.
 *
 * `replyTo` is null on purpose: From is already the office address, and a
 * Reply-To naming it a second time is a header that says nothing.
 */
async function ownAccountSender(
  schoolId: string,
  config: Record<string, Json | undefined>,
): Promise<MailSender> {
  const [{ email, name }, profile] = await Promise.all([
    senderIdentity(schoolId, config),
    schoolProfile(schoolId),
  ]);

  return {
    email,
    name,
    replyTo: null,
    via: email ? 'own-account' : 'profile-only',
    code: profile?.code ?? null,
  };
}

/**
 * Which of the two sender resolvers this account gets.
 *
 * One line, named, because it is a rule rather than a convenience: the answer
 * depends on WHOSE credentials are sending, and every provider branch in
 * `sendEmail` has to make the same choice. Inlining the ternary three times is
 * how the SES path came to apply the cascade while the SMTP path beside it
 * quietly did not.
 *
 * The SES branch still calls `resolveMailSender` directly and is left that way
 * deliberately — it predates this split, the platform is moving off it, and a
 * behaviour change to a live sending path buys nothing on the way out.
 */
async function senderForAccount(
  schoolId: string,
  integration: Integration,
): Promise<MailSender> {
  return integration.shared
    ? resolveMailSender(schoolId, integration.config)
    : ownAccountSender(schoolId, integration.config);
}

/**
 * What to tell somebody when there is no legitimate address to send as.
 *
 * Two refusals, two different next actions, and naming the wrong one sends a
 * person to a screen that already looks correct. Shared by every provider
 * because the sentences are about the SCHOOL's configuration, not about who
 * carries the mail — which is why neither of them says "Amazon" any more. That
 * word was accurate for exactly as long as SES was the only sender, and a
 * sentence that names the wrong vendor is worse than one that names none.
 */
function senderRefusal(via: MailSender['via']): string {
  return via === 'unverified'
    ? 'This school has not verified the address it sends from. Open Settings → Mail sender and follow the verification link sent to it.'
    : 'This school has no email address to send as — add one on Settings → School profile.';
}

/**
 * Which channels this school can send on, without saying how.
 *
 * The one thing about `school_integrations` a non-admin screen is allowed to
 * know. A front-desk clerk may not read the API key, but they must be told
 * whether pressing Send will do anything — a compose box that offers SMS to a
 * school that has never configured a gateway produces four hundred `skipped`
 * rows in the log and a clerk who believes the parents were told.
 *
 * Booleans only. No provider, no config, no key names — the moment this
 * returns a shape richer than "yes or no" it becomes a credential leak with an
 * innocent-looking call site.
 *
 * `smtp` is the kind and `email` is the word people use; the mapping happens
 * here so callers speak in channels, like the rest of this module.
 */

export async function channelReadiness(
  schoolId: string,
): Promise<Record<MessageChannel, ChannelReadiness>> {
  const supabase = createAdminClient();

  const [{ data: own }, { data: shared }, profile] = await Promise.all([
    supabase
      .from('school_integrations')
      .select('kind, is_enabled')
      .eq('school_id', schoolId)
      .eq('kind', 'smtp'),
    supabase
      .from('platform_integrations')
      .select('kind, is_enabled')
      .eq('kind', 'smtp'),
    schoolProfile(schoolId),
  ]);

  const ownRows = new Map((own ?? []).map((row) => [row.kind, row.is_enabled]));
  const sharedRows = new Map((shared ?? []).map((row) => [row.kind, row.is_enabled]));

  /**
   * Live on a channel, by exactly the rule `loadIntegration` sends by.
   *
   * The school's own row decides where it exists — including when it is off,
   * which is a deliberate silence and must not fall through to the shared
   * account. Otherwise the platform's account carries it, PROVIDED the school
   * has stated the identity that account cannot supply.
   *
   * That proviso is the honest half. A shared gateway can send for anybody; it
   * cannot say who from. An SMS with no registered sender header and an email
   * with no from-address are both refused downstream, so offering the channel
   * in a compose box would produce a screenful of `skipped` rows and a clerk
   * who believes the parents were told — the exact failure this function was
   * written to prevent.
   *
   * WhatsApp takes no proviso: Meta sends from the number that owns the
   * credential, so a shared account really can carry any school's message. The
   * consequence is that they all share one WhatsApp number — see 0309.
   */
  const live = (kind: 'smtp', identity: boolean): ChannelReadiness => {
    const mine = ownRows.get(kind);
    if (mine !== undefined) return mine ? 'on' : 'off';
    if (!(sharedRows.get(kind) ?? false)) return 'no-provider';
    return identity ? 'on' : 'no-identity';
  };

  return {
    // Withdrawn on 2026-12-18: see OFFERED_CHANNELS. Off for every school,
    // whatever its integrations say, so no screen offers either and the
    // queue-time checks skip them.
    sms: 'off',
    email: live('smtp', Boolean(profile?.email?.trim())),
    whatsapp: 'off',
    /**
     * Platform-wide, not per-school — and the only channel of the four that is.
     *
     * The other three are an integration a school (or the platform) switches on
     * and an identity it sends under. Push has neither: there is one Firebase
     * project for the estate, every tenant's devices register against it, and a
     * school cannot turn it on or off or bring its own. So the question is only
     * "does this process hold the service account", and the answer is the same
     * for every school in the estate.
     */
    push: isFcmConfigured() ? 'on' : 'no-provider',
  };
}

/**
 * The same question, answered with a boolean.
 *
 * Kept exactly as it was, and kept as the only exported shape that may reach a
 * client component — see `resolveMailSender` on why this one stays booleans. It
 * now derives from `channelReadiness` rather than repeating the rule, so the
 * two can no longer drift: there was one rule and two copies of it waiting to
 * disagree the next time the fallback changed.
 */
export async function configuredChannels(
  schoolId: string,
): Promise<Record<MessageChannel, boolean>> {
  const readiness = await channelReadiness(schoolId);
  return {
    sms: readiness.sms === 'on',
    email: readiness.email === 'on',
    whatsapp: readiness.whatsapp === 'on',
    push: readiness.push === 'on',
  };
}



/* -------------------------------------------------------------------------- */
/* The log                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * What an email row previews: its subject, then the start of its text.
 *
 * It used to be the subject alone, so the log could say THAT a fee reminder
 * was emailed and never what it said. The plain-text part is the honest body —
 * the HTML part is the same words with markup around them.
 */
function emailPreview(subject: string, plain: string): string {
  const text = plain.trim();
  return text ? `${subject}\n\n${text}` : subject;
}

/**
 * Whether PostgREST refused a write because a column does not exist yet.
 *
 * `sms_credits` arrives with 0633, and a deploy and a migration are two events
 * with a gap between them. In that gap an insert naming the column is refused
 * WHOLE — and a refused `message_log` insert is a message with no record at
 * all. So the writer retries without it: a row without its credit count is a
 * small loss, a missing row is the loss this table exists to prevent.
 */
function missingColumn(error: { code?: string; message?: string }, column: string): boolean {
  return (
    (error.code === 'PGRST204' || error.code === '42703') &&
    (error.message ?? '').includes(column)
  );
}

/**
 * Messages whose body IS the secret.
 *
 * The list itself is `lib/messaging/secret-purposes.ts`, shared with the
 * portal's read-side withholding so the two cannot drift. What belongs here is
 * why the WRITE side needs it at all:
 *
 *   1. `Target.secret` exists (0491) and works, and a caller has to remember
 *      it. `sendParentCredentials` did not, so "Dear Parent, your school portal
 *      login for DEMO is 9840022317 and password is mkqr4783" was written to
 *      `message_log.preview` in full. `redact()` masks a run of eight or more
 *      CAPITALS and digits; `generatePassword()` makes four lowercase letters
 *      and four digits, which that pattern cannot match. The password was
 *      legible to every member of the school holding the communication module,
 *      to anybody who exported the log to a spreadsheet, and — because the
 *      phone's Messages screen prints `preview` verbatim under a "Copy the
 *      message" button — to anybody holding an unlocked family phone. The web
 *      portal had refused to show those rows' wording all along, on the stated
 *      grounds that "a passcode is never in the log". It was.
 *
 *   2. The flag has no spelling in the QUEUE. `OutboxMessage` carries no such
 *      field and the drain sets none, so the same body queued instead of sent
 *      inline leaks however carefully the caller passed it — see the note on
 *      `deliverCode` in `lib/auth/auth-challenge.ts`.
 *
 * The purpose survives both, because it is on the row being written. So the
 * purpose is the rule and the flag is the belt: either one suppresses the
 * preview.
 */

async function record(
  asked: Target,
  channel: MessageChannel,
  recipient: string,
  status: SendOutcome['status'],
  provider: string | null,
  result: ProviderResult | null,
  body: string | null,
  /**
   * Why it did not go, when there is no provider to have said so.
   *
   * Every skip path below already works out a sentence for the CALLER — "No
   * mobile number on file", "SMS is not switched on" — and used to hand
   * `record` a null error, so the reason was computed and then thrown away.
   * The log then said `skipped` with no explanation, which is the one thing a
   * school actually needs from that row: they cannot fix what they are not
   * told. `result.error` still wins where a provider answered.
   */
  reason?: string,
): Promise<void> {
  /**
   * A credential purpose IS a secret body, whether or not the caller said so.
   *
   * Folded into `secret` here rather than tested at the `preview` line below,
   * for two reasons. The line itself is pinned by
   * `scripts/test/unit/password-reset.test.ts` — it is the invariant that
   * keeps a reset code out of a table the whole office can read, and it should
   * go on reading exactly as that test quotes it. And every other use of
   * `secret` in this file now gets the same answer for free, so there is one
   * notion of "this body may not be previewed" instead of two.
   */
  const target: Target = SECRET_PURPOSES.has(asked.purpose)
    ? { ...asked, secret: true }
    : asked;

  const row = {
    school_id: target.schoolId,
    channel,
    purpose: target.purpose,
    recipient,
    status,
    provider,
    provider_ref: result?.ref ?? null,
    error: result?.error ?? reason ?? null,
    // `secret` wins over everything: a body flagged as one is never previewed
    // as written — the code, the password and any link are taken out of it
    // first (0633). See the note on `Target.secret` — and on `SECRET_PURPOSES`,
    // which sets the same flag for the callers that forgot it and for the
    // queued sends that cannot carry it.
    preview: body ? (target.secret ? maskSecrets(body) : logPreview(body)) : null,
    entity_type: target.entityType ?? null,
    entity_id: target.entityId ?? null,
    outbox_id: target.outboxId ?? null,
    // Who it was for, where the sender knew — 0517.
    recipient_profile_id: target.recipientProfileId ?? null,
    recipient_kind: target.recipientKind ?? null,
    created_by: target.actorId ?? null,
  };

  const supabase = createAdminClient();

  /*
   * The SMS credits this body uses (0633) — what the gateway charges, which is
   * not one per message: the platform's own OTP is two. Recorded on every SMS
   * row, sent or not, because it describes the MESSAGE; what a school is
   * charged for is decided by the status, in SQL.
   */
  const credits = channel === 'sms' && body ? smsCredits(body) : null;

  let { error } = await supabase.from('message_log').insert({ ...row, sms_credits: credits });
  if (error && missingColumn(error, 'sms_credits')) {
    ({ error } = await supabase.from('message_log').insert(row));
  }

  // A lost log row must not turn a delivered message into a failed one. It is
  // reported to the server log and nowhere else, because the parent has the
  // message either way and the caller can do nothing about this.
  if (error) console.error('message_log write failed', error.message);
}

/* -------------------------------------------------------------------------- */
/* SMS                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The DLT id to send under, whichever way the caller named it.
 *
 * A `key` is looked up in the school's `dlt_templates` bag; an `id` is used as
 * given. A key with nothing stored against it resolves to null rather than to
 * the key itself — sending the literal string `fee_dues` as a registration
 * would be refused by the gateway, and a school that has not registered that
 * message yet is better served by the carrier's own decision.
 */
function resolveRegistration(
  config: Record<string, Json | undefined>,
  registration: SmsRegistration | undefined,
  /**
   * The bag to look an `authKey` up in — the PLATFORM's when the message is
   * going out on the platform's header, the school's when it overrode (0492).
   * Resolved by `authSmsRegistration` beside the header it belongs to, because
   * a header and a template id from two different entities is a silent drop.
   */
  authTemplates?: Record<string, Json | undefined>,
): string | null {
  if (!registration) return null;
  if ('id' in registration) return registration.id?.trim() || null;

  if ('authKey' in registration) {
    const stored = (authTemplates ?? {})[registration.authKey];
    return typeof stored === 'string' && stored.trim() !== '' ? stored.trim() : null;
  }

  const bag = (config.dlt_templates ?? {}) as Record<string, string>;
  const stored = bag[registration.key];
  return typeof stored === 'string' && stored.trim() !== '' ? stored.trim() : null;
}

/**
 * What to tell somebody when there is no header to send under.
 *
 * Two different gaps wearing one sentence, and they are fixed on two different
 * screens by two different people. A fee reminder with no header is the
 * school's own profile field; a login code with no header, on the platform's
 * shared account, is the platform's own registration — and telling a school
 * administrator to "add a sender ID on Settings → School profile" for that one
 * sends them to a screen where filling the field in would OVERRIDE the platform
 * default they are supposed to be using, and still not send (0492).
 */
function noSenderDetail(isAuth: boolean, shared: boolean): string {
  if (isAuth && shared) {
    return (
      'Login and OTP messages have no sender ID yet — the platform administrator ' +
      'sets one on Master -> Integrations -> Shared accounts.'
    );
  }
  return 'This school has no SMS sender ID -- add one on Settings -> School profile.';
}

/**
 * Send one notification to one PERSON, across every device they have.
 *
 * ── Why the argument is a profile id and not a token ──────────────────────
 * Because a token is not a person and does not keep. Between the moment a
 * campaign is queued and the moment the drain reaches it, a parent may have
 * reinstalled the app, signed in on a tablet, or cleared a browser — so a token
 * captured at queue time is a guess about the future, while a profile id is a
 * fact. The tokens are therefore resolved HERE, at send time, which is also
 * what lets one queued row reach a phone bought after the row was written.
 *
 * ── Why a dead token is deleted rather than retried ──────────────────────
 * Tokens rot and nothing else prunes them. `device_tokens` is insert-only in
 * every other path, so a table that has taken a token for every install a
 * school has ever made would have the campaign pay, forever, for phones that
 * were wiped years ago. FCM says `UNREGISTERED` / `INVALID_ARGUMENT` for those
 * and will say it every time, so the row goes — see `classify` in `fcm.ts` for
 * why a 401 emphatically does NOT count as one of these.
 *
 * The delete is deliberately not awaited against the send's success: pruning is
 * housekeeping, and a school's message must not fail because a cleanup did.
 */
export async function sendPush(
  target: Target,
  profileId: string | null,
  title: string,
  body: string,
  options?: { link?: string | null; data?: Record<string, string> },
): Promise<SendOutcome> {
  /*
   * ── Why these three skips name themselves ──────────────────────────────────
   * They are one status and three different decisions, and the drain has to tell
   * them apart. It asks `outcome.code !== 'not-configured'` before swapping a
   * push onto its SMS fallback — the point being that a person with no phone is
   * worth paying for an SMS over, and a DEPLOYMENT with no Firebase key is not:
   * that is a setup gap, and the whole estate falling back to billed SMS because
   * nobody pasted a service account is an invoice, not a recovery.
   *
   * None of these returns set `code`, so the test read `undefined !==
   * 'not-configured'` and was true every single time. The guard could never fire
   * and the case it was written for was the one it let through.
   */
  // What the log keeps: the heading and the text, as the phone shows them.
  const pushText = title ? `${title}\n${body}` : body;

  if (!profileId) {
    const detail = 'No app account on file.';
    await record(target, 'push', '—', 'skipped', null, null, pushText, detail);
    return { channel: 'push', status: 'skipped', detail, code: 'no-account' };
  }

  if (!isFcmConfigured()) {
    const detail =
      'App notifications are not switched on for this platform — FIREBASE_SERVICE_ACCOUNT is not set.';
    await record(target, 'push', profileId, 'skipped', 'fcm', null, pushText, detail);
    return { channel: 'push', status: 'skipped', detail, code: 'not-configured' };
  }

  const supabase = createAdminClient();

  /**
   * Scoped by school as well as by person, because one account can hold posts
   * in several (`school_members`) and a device registered while standing in one
   * school must not receive another's business — the tenancy bug 0508 fixed for
   * the bell, stated here before it can be made again.
   */
  const { data: tokens } = await supabase
    .from('device_tokens')
    .select('token')
    .eq('profile_id', profileId)
    .eq('school_id', target.schoolId);

  const list = (tokens ?? []).map((row) => row.token);
  if (list.length === 0) {
    // A browser counts as a device here. Being signed in is not enough: a
    // browser is registered only once notifications are allowed for the site.
    const detail =
      'No browser or phone has notifications switched on for this person in this school.';
    await record(target, 'push', profileId, 'skipped', 'fcm', null, pushText, detail);
    // The one skip that SHOULD become `unreachable` and buy an SMS: there is a
    // person to reach and no device to reach them on.
    return { channel: 'push', status: 'skipped', detail, code: 'no-device' };
  }

  // No rate limiting here: the adapter takes a slot per device, which is the
  // unit that actually becomes an HTTPS request. Gating once per PERSON would
  // let somebody with four devices through on one slot.
  // Push is the one channel whose `recipient` already IS the person, so it can
  // always answer this — the hat still comes from the caller.
  const pushTarget = { ...target, recipientProfileId: target.recipientProfileId ?? profileId };

  const outcome = await sendFcmMulticast(list, {
    title,
    body,
    link: options?.link ?? null,
    data: {
      ...options?.data,
      /**
       * Who this is for, and where.
       *
       * One phone can hold several logins signed in at once (the app's
       * account switcher), and every one of them registers the SAME FCM
       * token — `device_tokens` is keyed on `(profile_id, token)` since 0613,
       * the token is per install. So a push for the mother and a push for the
       * teacher arrive at the same device indistinguishable, and the app
       * filed both under whoever happened to be on screen.
       *
       * Named here rather than left to callers because it is not a caller's
       * choice: it is who the row we just selected belongs to.
       */
      profile_id: profileId,
      school_id: target.schoolId,
    },
  });

  if (outcome.deadTokens.length > 0) {
    // Not awaited on the send path's behalf — see the header.
    void supabase.from('device_tokens').delete().in('token', outcome.deadTokens);
  }

  const status = outcome.ok ? 'sent' : 'failed';
  await record(
    pushTarget,
    'push',
    profileId,
    status,
    'fcm',
    { ok: outcome.ok, ref: outcome.ref, error: outcome.error, code: outcome.code },
    pushText,
  );

  return {
    channel: 'push',
    status,
    detail: outcome.ok
      ? `Delivered to ${list.length - outcome.deadTokens.length} device(s).`
      : (outcome.error ?? 'Firebase refused the notification.'),
    code: outcome.code,
  };
}

/**
 * SMS and WhatsApp are no longer offered (2026-12-18): messages go by app
 * notification, the notice board and email. A constant rather than a setting,
 * because nothing on any screen may turn either back on.
 */
export const SMS_AND_WHATSAPP_WITHDRAWN = true;

const WITHDRAWN_DETAIL = {
  sms: 'SMS is no longer offered. Messages go by app notification and email.',
  whatsapp: 'WhatsApp is no longer offered. Messages go by app notification and email.',
} as const;

export async function sendSms(
  target: Target,
  to: string | null,
  written: string,
  /** Which registration this exact body was cleared under — see `SmsRegistration`. */
  registration?: SmsRegistration,
): Promise<SendOutcome> {
  // `₹` spelt `Rs.` — see `smsText`. Before anything is logged or counted, so
  // the log shows, and the credits count, what the phone received.
  const body = smsText(written);

  // Withdrawn on 2026-12-18 (OFFERED_CHANNELS). Refused here, the one door
  // every SMS goes through, so a caller that was missed, an older app build or
  // an alert rule saved before then cannot send one. Logged as skipped so the
  // message log says why nothing went.
  if (SMS_AND_WHATSAPP_WITHDRAWN) {
    await record(target, 'sms', to?.trim() || '—', 'skipped', null, null, body, WITHDRAWN_DETAIL.sms);
    return { channel: 'sms', status: 'skipped', detail: WITHDRAWN_DETAIL.sms };
  }

  if (!to || to.trim() === '') {
    const detail = 'No mobile number on file.';
    await record(target, 'sms', '—', 'skipped', null, null, body, detail);
    return { channel: 'sms', status: 'skipped', detail };
  }

  const integration = await loadIntegration(target.schoolId, 'sms');
  if (!integration || !integration.enabled) {
    const detail = 'SMS is not switched on for this school — your platform administrator sets it up.';
    await record(target, 'sms', to, 'skipped', integration?.provider ?? null, null, body, detail);
    return { channel: 'sms', status: 'skipped', detail };
  }

  /*
   * Whose header this goes out under.
   *
   * An authentication message asks a different question from every other kind
   * — the platform's registration by default, the school's only if it has one
   * (0492) — and the answer carries the template bag with it, because header
   * and template id must come from the same principal entity or the carrier
   * drops the message without telling anybody.
   */
  const auth = 'authKey' in (registration ?? {})
    ? await authSmsRegistration(target.schoolId, integration)
    : null;

  // The school's own header, from its profile — see `smsSenderId`.
  const sender = auth ? auth.sender : await smsSenderId(target.schoolId, integration.config);

  /* ---- Spring Edge ------------------------------------------------------ */
  //
  // Two parameters and a sender header: no account SID, and no template id in
  // the request. Spring Edge holds the DLT registration against the sender ID
  // on its own portal and matches on the body, so `templateKey` is genuinely
  // not deliverable here — see the note in `springedge.ts`. It is ignored
  // rather than faked, because a fabricated parameter is worse than none.
  if (integration.provider === 'springedge') {
    const apiKey = text(integration.secrets, 'api_key');

    if (!sender || !apiKey) {
      const detail = !sender
        ? noSenderDetail(Boolean(auth), integration.shared)
        : 'Spring Edge needs an API key before it can send.';
      await record(target, 'sms', to, 'skipped', 'springedge', null, body, detail);
      return { channel: 'sms', status: 'skipped', detail };
    }

    const result = await sendSpringEdgeSms({ apiKey, sender, to, body });

    await record(target, 'sms', to, result.ok ? 'sent' : 'failed', 'springedge', result, body);

    return {
      channel: 'sms',
      status: result.ok ? 'sent' : 'failed',
      detail: result.ok ? 'SMS sent.' : (result.error ?? 'The SMS could not be sent.'),
      // `template-mismatch` tells the drain not to retry — see springedge.ts.
      code: result.ok ? null : (result.code ?? null),
    };
  }

  if (integration.provider !== 'kaleyra') {
    const detail = `No adapter for ${integration.provider} yet — only Kaleyra and Spring Edge can send today.`;
    await record(target, 'sms', to, 'skipped', integration.provider, null, body, detail);
    return { channel: 'sms', status: 'skipped', detail };
  }

  const sid = text(integration.config, 'sid');
  const apiKey = text(integration.secrets, 'api_key');

  if (!sid || !sender || !apiKey) {
    const detail = !sender
      ? noSenderDetail(Boolean(auth), integration.shared)
      : 'Kaleyra needs an account SID and an API key before it can send.';
    await record(target, 'sms', to, 'skipped', 'kaleyra', null, body, detail);
    return { channel: 'sms', status: 'skipped', detail };
  }

  // Absent is allowed either way: a school on a non-Indian route needs no
  // registration, and the carrier is the thing that decides, not this code.
  const templateId = resolveRegistration(integration.config, registration, auth?.templates);

  const result = await sendKaleyraSms({ sid, apiKey, sender, to, body, templateId });

  await record(target, 'sms', to, result.ok ? 'sent' : 'failed', 'kaleyra', result, body);

  await noteDeliveryOutcome(target.schoolId, 'sms', result);

  return {
    channel: 'sms',
    status: result.ok ? 'sent' : 'failed',
    detail: result.ok ? 'SMS sent.' : (result.error ?? 'The SMS could not be sent.'),
  };
}

/* -------------------------------------------------------------------------- */
/* WhatsApp                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Send one WhatsApp message.
 *
 * ── Why only Meta (and Spring Edge) ───────────────────────────────────────
 * The settings screen offers Meta, Spring Edge, Gupshup, Interakt and WATI
 * because those are what schools are sold. Meta's Cloud API is implemented,
 * and so is Spring Edge, whose WhatsApp API is Meta's format at another
 * address with another key — see `whatsapp.ts`. The other three
 * are resellers with their own envelopes, and posting Meta-shaped JSON at a
 * different API would fail in a way that reads like a credential problem — so
 * they are SKIPPED with a reason instead, which is a setup gap a school can act
 * on rather than a mystery.
 */
export async function sendWhatsapp(
  target: Target,
  to: string | null,
  body: string,
  /** The approved template this body was cleared under — see `WhatsappTemplate`. */
  template?: WhatsappTemplate,
): Promise<SendOutcome> {
  // Withdrawn on 2026-12-18, replies included: see `sendSms`.
  if (SMS_AND_WHATSAPP_WITHDRAWN) {
    await record(target, 'whatsapp', to?.trim() || '\u2014', 'skipped', null, null, body, WITHDRAWN_DETAIL.whatsapp);
    return { channel: 'whatsapp', status: 'skipped', detail: WITHDRAWN_DETAIL.whatsapp };
  }

  if (!to || to.trim() === '') {
    const detail = 'No mobile number on file.';
    await record(target, 'whatsapp', '\u2014', 'skipped', null, null, body, detail);
    return { channel: 'whatsapp', status: 'skipped', detail };
  }

  const integration = await loadIntegration(target.schoolId, 'whatsapp');
  /*
    The switch is "Send WhatsApp messages" — broadcasts and alerts. A reply
    typed to a parent inside the 24-hour window THEY opened is answering, not
    broadcasting, and is allowed while the switch is off (2026-12-09): the
    shared account can then take parents' messages and answer them while its
    templates wait for approval, without every school's alerts being routed to
    WhatsApp and refused.
  */
  if (!integration || (!integration.enabled && !template?.freeForm)) {
    const detail = 'WhatsApp is not switched on for this school \u2014 your platform administrator sets it up.';
    await record(target, 'whatsapp', to, 'skipped', integration?.provider ?? null, null, body, detail);
    return { channel: 'whatsapp', status: 'skipped', detail };
  }

  const provider = integration.provider;
  if (!isSendableWhatsappProvider(provider)) {
    const detail = `No adapter for ${provider} yet \u2014 only the Meta Cloud API and Spring Edge can send today.`;
    await record(target, 'whatsapp', to, 'skipped', integration.provider, null, body, detail);
    return { channel: 'whatsapp', status: 'skipped', detail };
  }

  const phoneNumberId = text(integration.config, 'phone_number_id');
  /*
    Spring Edge issues one API key for SMS and WhatsApp alike, so a WhatsApp
    row left without a key borrows the one the school's Spring Edge SMS
    already uses rather than asking for it twice.
  */
  const accessToken =
    text(integration.secrets, 'access_token') ||
    (provider === 'springedge' ? await springEdgeApiKeyFor(target.schoolId) : null);

  if (!phoneNumberId || !accessToken) {
    const detail =
      provider === 'springedge'
        ? 'WhatsApp needs a phone number ID and a Spring Edge API key (here or on the SMS gateway) before it can send.'
        : 'WhatsApp needs a phone number ID and an access token before it can send.';
    await record(target, 'whatsapp', to, 'skipped', provider, null, body, detail);
    return { channel: 'whatsapp', status: 'skipped', detail };
  }

  const result = await sendViaMeta({
    provider,
    phoneNumberId,
    accessToken,
    // A drain retry of the same outbox row is then the same message to Spring
    // Edge, not a second one. Inline sends have no row and no key.
    idempotencyKey: target.outboxId ? `outbox-${target.outboxId}` : null,
    to,
    body,
    /**
     * The message's own template first, the school's default second.
     *
     * A school that registered one generic template configures it once on the
     * integrations screen and every message rides it. A school that got a
     * specific wording approved names it on the template row, and that must
     * win — an approval nothing sends under is an approval that was chased for
     * nothing.
     *
     * Absent from both is allowed and usually wrong: without a template Meta
     * refuses anything outside a 24-hour window the parent opened. The refusal
     * is explicit, so the log explains itself.
     */
    templateName: template?.freeForm
      ? null
      : template?.name?.trim() || text(integration.config, 'template_name'),
    templateLanguage:
      template?.language?.trim() || text(integration.config, 'template_language'),
    media: template?.freeForm ? template.media ?? null : null,
  });

  const logged =
    template?.freeForm && template.media
      ? `📎 ${template.media.label ?? template.media.filename ?? template.media.kind}${body.trim() ? `\n${body}` : ''}`
      : body;
  await record(target, 'whatsapp', to, result.ok ? 'sent' : 'failed', provider, result, logged);

  await noteDeliveryOutcome(target.schoolId, 'whatsapp', result);

  return {
    channel: 'whatsapp',
    status: result.ok ? 'sent' : 'failed',
    detail: result.ok ? 'WhatsApp message sent.' : (result.error ?? 'It could not be sent.'),
    code: result.code ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* Email                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Credentials that stopped working are worth saying so.
 *
 * ── The state this exists to prevent ───────────────────────────────────────
 * `is_verified` and `last_error` on `school_integrations` were written by one
 * thing only: the "test connection" button on the integrations screen. Nothing
 * that actually SENT ever wrote back. So a credential verified once stayed
 * verified for ever, and a credential that died in the field left the console
 * showing a green tick and an empty error.
 *
 * Found by testing rather than reasoning: all four schools on this platform were
 * stamped verified on 3 September, and every one of them was refused by Gmail
 * on 16 September with `535-5.7.8 Username and Password not accepted`. An app
 * password had been revoked or expired in the fortnight between. Nothing in the
 * product knew, because nothing asked again.
 *
 * ── Why only some failures clear the tick ──────────────────────────────────
 * A refusal to authenticate is a fact about the credential and is recorded as
 * one. A timeout, a rate limit, a mailbox that bounced — those are facts about
 * a moment, and clearing the verification on one of them would turn a busy
 * evening into a wall of scary red across every school. So `is_verified` is
 * cleared only for the errors that say the account itself will not open, and
 * `last_error` is written for anything that fails.
 */
const AUTH_FAILURE =
  /\b(535|534|530|Invalid login|authentication failed|Username and Password not accepted|invalid credentials|unauthorized)\b/i;

async function noteDeliveryOutcome(
  schoolId: string,
  kind: 'sms' | 'smtp' | 'whatsapp',
  result: { ok: boolean; error?: string | null },
): Promise<void> {
  const supabase = createAdminClient();

  const patch: { last_error: string | null; is_verified?: boolean } = result.ok
    ? { last_error: null }
    : { last_error: (result.error ?? 'The message could not be sent.').slice(0, 500) };

  // A send that worked clears a stale error but does NOT set `is_verified`:
  // that word means "somebody tested this", and a message going out is not the
  // same claim. A refusal to authenticate clears it, because that IS the claim
  // failing.
  if (!result.ok && AUTH_FAILURE.test(patch.last_error ?? '')) patch.is_verified = false;

  try {
    /*
      The same two-step the sender itself uses.

      `resolveIntegration` reads the school's own row and falls back to the
      platform-wide one, and this has to follow it or it writes nowhere. SMS on
      this deployment is configured ONLY at the platform level — there is no
      `school_integrations` row of kind `sms` anywhere — so the first version of
      this function, which updated the school table alone, was a silent no-op
      for every SMS on the system. Caught by checking which table the SMS
      credentials actually live in rather than assuming they sat beside the
      mail ones.
    */
    const own = await supabase
      .from('school_integrations')
      .update(patch)
      .eq('school_id', schoolId)
      .eq('kind', kind)
      .select('id');

    if (!own.error && (own.data?.length ?? 0) > 0) return;

    await supabase.from('platform_integrations').update(patch).eq('kind', kind);
  } catch {
    // Recording why a message failed must never be the reason another one does.
    // `message_log` already has the failure; this is the console's copy of it.
  }
}

export async function sendEmail(
  target: Target,
  to: string | null,
  subject: string,
  html: string,
  plain: string,
  /** Loaded once per campaign by the caller, not once per recipient. */
  attachments?: { filename: string; content: Buffer }[],
): Promise<SendOutcome> {
  if (!to || to.trim() === '') {
    const detail = 'No email address on file.';
    await record(target, 'email', '—', 'skipped', null, null, emailPreview(subject, plain), detail);
    return { channel: 'email', status: 'skipped', detail };
  }

  const integration = await loadIntegration(target.schoolId, 'smtp');
  if (!integration || !integration.enabled) {
    const detail = 'Email is not switched on for this school — your platform administrator sets it up.';
    await record(target, 'email', to, 'skipped', integration?.provider ?? null, null, emailPreview(subject, plain), detail);
    return { channel: 'email', status: 'skipped', detail };
  }

  /* ---- Amazon SES, over the API ----------------------------------------- */
  //
  // The platform's own account, and the one every school ends up on. Handled
  // before the SMTP branch rather than inside it because it is not SMTP: there
  // is no host, no port and no connection, and the sender is resolved against
  // verified identities rather than taken from the profile and hoped for.
  if (integration.provider === SES_API_PROVIDER) {
    const sender = await resolveMailSender(target.schoolId, integration.config);
    const region = text(integration.config, 'region');
    const accessKeyId = text(integration.config, 'access_key_id');
    const secretAccessKey = text(integration.secrets, 'secret_access_key');

    if (!region || !accessKeyId || !secretAccessKey) {
      const detail = 'The shared SES account is missing a region or its access key.';
      await record(target, 'email', to, 'skipped', 'ses_api', null, emailPreview(subject, plain), detail);
      return { channel: 'email', status: 'skipped', detail };
    }

    if (!sender.email) {
      // Two different problems, two different next actions — see `senderRefusal`.
      const detail = senderRefusal(sender.via);
      await record(target, 'email', to, 'skipped', 'ses_api', null, emailPreview(subject, plain), detail);
      return { channel: 'email', status: 'skipped', detail };
    }

    // Before anything is signed or sent. A message to a dead mailbox is not a
    // wasted message, it is a mark against the account's reputation.
    const suppression = await isSuppressed(target.schoolId, to);
    if (suppression.blocked) {
      const detail = suppression.reason ?? 'This address is suppressed.';
      await record(target, 'email', to, 'skipped', 'ses_api', null, emailPreview(subject, plain), detail);
      return { channel: 'email', status: 'skipped', detail };
    }

    const credentials: SesCredentials = {
      region,
      accessKeyId,
      secretAccessKey,
      configurationSet: text(integration.config, 'configuration_set'),
    };

    const result = await sendSesEmail(credentials, {
      to,
      subject,
      html,
      text: plain,
      fromEmail: sender.email,
      fromName: sender.name,
      replyTo: sender.replyTo,
      attachments,
      // The school's code, echoed back on every bounce and complaint. Without
      // it an event has to be matched against a partitioned table by id.
      tags: sender.code ? { school: sender.code } : undefined,
    });

    await record(
      target,
      'email',
      to,
      result.ok ? 'sent' : 'failed',
      'ses_api',
      result,
      emailPreview(subject, plain),
    );

    await noteDeliveryOutcome(target.schoolId, 'smtp', result);

    return {
      channel: 'email',
      status: result.ok ? 'sent' : 'failed',
      detail: result.ok ? 'Email sent.' : (result.error ?? 'The email could not be sent.'),
    };
  }

  /* ---- Who this mail goes out as ---------------------------------------- */
  //
  // Two different questions, and WHOSE ACCOUNT is sending decides which one.
  //
  // A school on its OWN mail row supplied those credentials itself, and the
  // server behind them is the authority on what they may send as. Nothing to
  // verify, nothing to rewrite: the From is the address on the school's
  // profile, which is the whole point — a parent should get mail from their
  // child's school, not from this software.
  //
  // A school on the PLATFORM's shared account is a different matter, and this
  // is the line that was missing. That account authenticates a domain this
  // platform owns, so an address it has never heard of is not refused so much
  // as delivered into a spam folder — which is worse, because `message_log`
  // then says `sent`. `resolveMailSender` is the cascade that settles it: the
  // school's own domain where that is verified, otherwise the platform domain
  // carrying the school's address as Reply-To.
  //
  // Until this split existed the cascade ran on the SES path only, so moving
  // the platform to any other provider would have quietly reverted every
  // school to an unaligned From — the exact failure the cascade was written
  // to prevent, reintroduced by a provider change that looks unrelated.
  const sender: MailSender = await senderForAccount(target.schoolId, integration);

  if (!sender.email) {
    const detail = senderRefusal(sender.via);
    await record(target, 'email', to, 'skipped', integration.provider, null, emailPreview(subject, plain), detail);
    return { channel: 'email', status: 'skipped', detail };
  }

  // Every sending account has a reputation to lose, not only the platform's.
  // A school burning its OWN Gmail on addresses that bounce gets that account
  // rate-limited by Google, and the first symptom is every message after it
  // failing for a school that changed nothing. Checked on both paths for the
  // same reason the SES branch checks it: a mailbox that does not exist will
  // not start existing, so a re-attempt is a bounce this platform chose.
  const suppression = await isSuppressed(target.schoolId, to);
  if (suppression.blocked) {
    const detail = suppression.reason ?? 'This address is suppressed.';
    await record(target, 'email', to, 'skipped', integration.provider, null, emailPreview(subject, plain), detail);
    return { channel: 'email', status: 'skipped', detail };
  }

  const { email: fromEmail, name: fromName } = sender;

  /* ---- Resend, over the API --------------------------------------------- */
  //
  // Ahead of the SMTP branch rather than inside it because it is not SMTP:
  // there is no host, no port and no connection. See the head of
  // `lib/messaging/resend.ts` for why the API and not the SMTP endpoint.
  if (integration.provider === RESEND_PROVIDER) {
    const apiKey = text(integration.secrets, 'api_key');

    if (!apiKey) {
      const detail = integration.shared
        ? 'The shared Resend account is missing its API key.'
        : "This school's own Resend account is missing its API key.";
      await record(target, 'email', to, 'skipped', RESEND_PROVIDER, null, emailPreview(subject, plain), detail);
      return { channel: 'email', status: 'skipped', detail };
    }

    const result = await sendResendEmail(
      { apiKey },
      {
        to,
        subject,
        html,
        text: plain,
        fromEmail,
        fromName,
        replyTo: sender.replyTo,
        attachments,
        // The school's code, echoed back on every bounce and complaint, so an
        // event arriving an hour later is attributable without searching a
        // partitioned table. Same reasoning as the SES tag above.
        tags: sender.code ? { school: sender.code } : undefined,
      },
    );

    await record(
      target,
      'email',
      to,
      result.ok ? 'sent' : 'failed',
      RESEND_PROVIDER,
      result,
      emailPreview(subject, plain),
    );

    await noteDeliveryOutcome(target.schoolId, 'smtp', result);

    return {
      channel: 'email',
      status: result.ok ? 'sent' : 'failed',
      detail: result.ok ? 'Email sent.' : (result.error ?? 'The email could not be sent.'),
    };
  }

  /* ---- Anything that is not Kaleyra speaks SMTP ------------------------- */
  //
  // Custom, SendGrid, Mailgun, SES and Postmark all publish an SMTP endpoint.
  // They differ in hostname and in what they call the username, not in
  // protocol — so one adapter serves all five, and a school can point this at a
  // provider nobody here has heard of.
  if (integration.provider !== 'kaleyra') {
    const host = text(integration.config, 'host');
    const port = Number(integration.config.port ?? 0);
    const password = text(integration.secrets, 'password');

    if (!host || !port || !password) {
      // The sender was settled above, so what is left is the account itself —
      // and WHOSE account it is decides who can fix it.
      const detail = integration.shared
        ? 'The shared mail account is missing a server, a port or a password.'
        : "This school's own mail account is missing a server, a port or a password.";
      await record(target, 'email', to, 'skipped', integration.provider, null, emailPreview(subject, plain), detail);
      return { channel: 'email', status: 'skipped', detail };
    }

    const result = await sendSmtpEmail(
      {
        host,
        port,
        // 465 is implicit TLS; 587 starts plain and upgrades. Taking the
        // school's own answer rather than guessing from the port, because a
        // provider on a non-standard port would be guessed wrong.
        secure: integration.config.secure === true,
        username: text(integration.config, 'username'),
        password,
        fromEmail,
        fromName,
        // Null on a school's own account, the office address when the platform
        // is sending for it. See `resolveMailSender`.
        replyTo: sender.replyTo,
      },
      { to, subject, html, text: plain, attachments },
    );

    await record(
      target,
      'email',
      to,
      result.ok ? 'sent' : 'failed',
      integration.provider,
      result,
      emailPreview(subject, plain),
    );

    await noteDeliveryOutcome(target.schoolId, 'smtp', result);

    return {
      channel: 'email',
      status: result.ok ? 'sent' : 'failed',
      detail: result.ok ? 'Email sent.' : (result.error ?? 'The email could not be sent.'),
    };
  }

  const sid = text(integration.config, 'sid');
  const apiKey = text(integration.secrets, 'api_key');

  // `fromEmail` is settled above and cannot be null here.
  if (!sid || !apiKey) {
    const detail = 'Kaleyra email needs an account SID, a sender address and an API key.';
    await record(target, 'email', to, 'skipped', 'kaleyra', null, emailPreview(subject, plain), detail);
    return { channel: 'email', status: 'skipped', detail };
  }

  /*
    A message that NEEDS a reply address is refused here, not sent and hoped for.

    `sender.replyTo` is set only on the platform-domain branch of
    `resolveMailSender` — the school sends as `<code>@<platform domain>` and the
    reply is the only route back to its office. Kaleyra's email body shape is a
    best reading of their API (see `lib/messaging/kaleyra.ts`), so `reply_to`
    may be ignored rather than refused, and a silently dropped reply address
    turns a fee reminder into a message no parent can answer.

    Schools sending as their OWN verified address are unaffected: their From is
    already the office, `replyTo` is null, and this never fires. So the refusal
    costs nothing until somebody puts a domain-less school on Kaleyra, and then
    it says so instead of quietly breaking the reply path.

    Delete this once `reply_to` is confirmed against a real Kaleyra console.
  */
  if (sender.replyTo) {
    const detail =
      'This school sends on the platform domain, which needs a reply address, and the Kaleyra email adapter cannot yet prove it carries one. Give the school its own verified sending domain, or use another provider.';
    await record(target, 'email', to, 'skipped', 'kaleyra', null, emailPreview(subject, plain), detail);
    return { channel: 'email', status: 'skipped', detail };
  }

  const result = await sendKaleyraEmail({
    sid,
    apiKey,
    fromEmail,
    fromName,
    to,
    subject,
    html,
    text: plain,
    replyTo: sender.replyTo,
  });

  await record(target, 'email', to, result.ok ? 'sent' : 'failed', 'kaleyra', result, emailPreview(subject, plain));

  return {
    channel: 'email',
    status: result.ok ? 'sent' : 'failed',
    detail: result.ok ? 'Email sent.' : (result.error ?? 'The email could not be sent.'),
  };
}
